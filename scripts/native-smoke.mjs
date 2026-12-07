import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { mkdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium, expect as baseExpect } from '@playwright/test';

// WebView2 startup includes CDP/IPC initialization on software-rendered CI.
// Playwright matcher timeouts are independent from page.setDefaultTimeout.
const expect = baseExpect.configure({ timeout: 15000 });

if (process.platform !== 'win32') throw new Error('This smoke test targets the Windows WebView2 build.');
const executable = resolve('src-tauri/target/debug/orbit-notes.exe');
await mkdir('artifacts/native', { recursive: true });
const results = [];
let application;
let browser;
let page;
let exit;
let closeHelper;
let closeHelperExit;
const port = 9225;
const menuScript = await readFile('scripts/native-menu.ps1', 'utf8');

async function nativeMenu(action) {
  const result = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', menuScript], {
    windowsHide: true,
    timeout: 45000,
    env: { ...process.env, ORBIT_SMOKE_PID: String(application.pid), ORBIT_SMOKE_ACTION: action },
  });
  return result.stdout.trim();
}

async function launch() {
  const started = Date.now();
  // Warm PowerShell before starting WebView2, outside the close timing window.
  // Read only the test's own decimal PID from stdin when finish() sends it.
  closeHelper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::WriteLine("ready"); [Console]::Out.Flush(); while ($null -ne ($taskLine = [Console]::ReadLine())) { $taskProcessId = 0; if (-not [int]::TryParse($taskLine, [ref]$taskProcessId) -or $taskProcessId -le 0) { throw "Invalid test process ID" }; $taskProcess = [System.Diagnostics.Process]::GetProcessById($taskProcessId); if (-not $taskProcess.CloseMainWindow()) { throw "Native main window was not found" }; [Console]::WriteLine("sent"); [Console]::Out.Flush() }',
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  closeHelperExit = once(closeHelper, 'exit');
  closeHelperExit.catch(() => undefined);
  closeHelper.stderr.on('data', (data) => process.stderr.write(data));
  await new Promise((resolveReady, rejectReady) => {
    let response = '';
    const timeout = setTimeout(() => rejectReady(new Error('Close helper did not initialize')), 45000);
    closeHelper.stdout.on('data', (data) => {
      response += String(data);
      if (response.includes('ready')) { clearTimeout(timeout); resolveReady(); }
    });
    closeHelper.once('error', (error) => { clearTimeout(timeout); rejectReady(error); });
    closeHelper.once('exit', (code) => {
      clearTimeout(timeout);
      rejectReady(new Error('Close helper exited before its close command: ' + code));
    });
  });
  console.log('Native WM_CLOSE helper ready; launching application');
  application = spawn(executable, [], {
    // This is the GUI under test; its first ShowWindow must remain visible.
    // Only the background PowerShell helper below is hidden.
    windowsHide: false,
    // Test config supplies API-level flags: elevated WebView2 hosts ignore
    // WEBVIEW2_* environment overrides. Production config has no debug port.
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  application.stdout.on('data', (data) => process.stdout.write(data));
  application.stderr.on('data', (data) => process.stderr.write(data));
  exit = once(application, 'exit');
  exit.catch(() => undefined);
  const applicationPid = application.pid;
  assert.ok(Number.isSafeInteger(applicationPid) && applicationPid > 0);
  const deadline = Date.now() + 45000;
  let endpoint;
  while (Date.now() < deadline) {
    if (application.exitCode !== null) throw new Error('Native app exited early: ' + application.exitCode);
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/version');
      if (response.ok) { endpoint = 'http://127.0.0.1:' + port; break; }
    } catch { /* Wait for WebView2 initialization. */ }
    await pause(250);
  }
  if (!endpoint) {
    const diagnostics = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$taskProcess = Get-Process -Id ' + applicationPid + ' -ErrorAction SilentlyContinue; $taskProcess | Select-Object Id,ProcessName,MainWindowTitle,MainWindowHandle,Responding | ConvertTo-Json -Compress; Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ' + applicationPid + ' -or $_.Name -eq "msedgewebview2.exe" } | Select-Object ProcessId,ParentProcessId,Name,@{Name="DebugFlags";Expression={([regex]::Matches($_.CommandLine,"--remote-debugging-[^ ]+") | ForEach-Object Value) -join " "}} | ConvertTo-Json -Compress; Get-NetTCPConnection -LocalPort ' + port + ' -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,State,OwningProcess | ConvertTo-Json -Compress',
    ], { windowsHide: true }).catch((error) => ({ stdout: error.stdout || String(error), stderr: error.stderr || '' }));
    console.error('Native startup diagnostics:', diagnostics.stdout, diagnostics.stderr);
  }
  assert.ok(endpoint, 'WebView2 CDP endpoint must initialize');
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  assert.ok(context, 'WebView2 context must exist');
  page = context.pages()[0] ?? await context.waitForEvent('page');
  page.on('pageerror', (error) => console.error('Native page error:', error.message));
  page.setDefaultTimeout(15000);
  await expect(page.getByRole('button', { name: 'Новая заметка', exact: true })).toBeEnabled();
  await expect(page.getByText('Загружаем заметки…', { exact: true })).toHaveCount(0);
  console.log('Native frontend initialized in', Date.now() - started, 'ms');
}

async function invoke(command, args = {}) {
  return page.evaluate(({ command, args }) => {
    if (!window.__TAURI_INTERNALS__) throw new Error('Expected the actual Tauri WebView, not demo mode.');
    return window.__TAURI_INTERNALS__.invoke(command, args);
  }, { command, args });
}
async function emit(event, payload) {
  return invoke('plugin:event|emit', { event, payload });
}
async function finish() {
  const closed = exit;
  // Signal the pre-warmed helper immediately after input. It targets only the
  // spawned application PID and exercises Rust's actual WindowEvent hook.
  closeHelper.stdin.end(String(application.pid) + '\n');
  let timeout;
  try {
    const [code] = await Promise.race([
      closed,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Native close handshake timed out')), 20000); }),
    ]);
    assert.equal(code, 0, 'Native process must exit successfully after flush');
  } finally { clearTimeout(timeout); }
  const [helperCode] = await closeHelperExit;
  assert.equal(helperCode, 0, 'WM_CLOSE helper must succeed');
  closeHelper = undefined;
  await browser.close().catch(() => undefined);
  browser = undefined;
  application = undefined;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try { await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(300) }); }
    catch { return; }
    await pause(100);
  }
  throw new Error('The previous WebView2 debug endpoint did not stop');
}

try {
  await launch();
  assert.equal(await invoke('plugin:app|identifier'), 'dev.orbit-notes.native-test',
    'Refusing to reset notes outside the isolated native test application');
  await assert.rejects(promisify(execFile)(executable, [], { windowsHide: true, timeout: 15000 }),
    (error) => error.code === 1 && /Orbit Notes уже запущен/.test(error.stderr),
    'A second native process must exit before opening the shared repository');
  assert.equal(application.exitCode, null, 'The first process must remain alive');
  results.push('A second native process is rejected while the first retains its lock');
  // The test config uses a separate application identifier and data directory.
  // Repeated manual runs can safely clean only that isolated Rust repository.
  const previous = await invoke('get_notes');
  for (const note of previous) await invoke('delete_note', { noteId: note.id });
  if (previous.length) {
    await page.reload();
    await expect(page.getByRole('button', { name: 'Новая заметка', exact: true })).toBeEnabled();
    await expect(page.getByText('Загружаем заметки…', { exact: true })).toHaveCount(0);
  }
  const seeds = [
    ['Полезные ссылки', 'Tauri • React • Jotai • Babylon.js'],
    ['Встреча с командой', 'Обсудить прототип и собрать обратную связь.'],
    ['План на неделю', 'Выбрать главное.\nОставить время для идей.\nДовести начатое до конца.'],
    ['Идеи для проекта', 'Хочу сделать уютное и спокойное рабочее пространство для заметок.\n\nГлавное — чтобы можно было быстро записывать мысли: открыть приложение, создать заметку и сразу начать писать, без лишних шагов.\n\nИ ещё важно внимание к деталям: аккуратная типографика, приятные отступы, понятные элементы и общее ощущение лёгкости и порядка.'],
  ];
  let selected;
  for (const [title, body] of seeds) {
    const created = await invoke('create_note');
    const saved = await invoke('update_note', { noteId: created.id, title, body });
    await emit('notes:created', saved);
    selected = saved;
  }
  assert.ok(selected);
  const ghostCreated = await invoke('create_note');
  const ghost = await invoke('update_note', { noteId: ghostCreated.id, title: 'Проверка позднего события', body: 'Удалить эту заметку' });
  await emit('notes:created', ghost);
  await page.getByRole('button', { name: /Проверка позднего события/ }).click();
  await page.getByRole('button', { name: 'Удалить заметку', exact: true }).click();
  await expect(page.getByRole('button', { name: /Проверка позднего события/ })).toHaveCount(0);
  await emit('notes:created', ghost);
  const afterLateEvent = await invoke('get_notes');
  assert.equal(afterLateEvent.some((note) => note.id === ghost.id), false);
  await expect(page.getByRole('button', { name: /Проверка позднего события/ })).toHaveCount(0);
  results.push('A delayed native created event cannot resurrect a successfully deleted note');
  await page.getByRole('button', { name: /Идеи для проекта/ }).click();
  await expect(page.getByRole('textbox', { name: 'Заголовок', exact: true })).toHaveValue('Идеи для проекта');
  await page.screenshot({ path: 'artifacts/native/notes.png', fullPage: true });
  results.push('Real Rust create/update and event synchronization passed');

  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  // Measure inside the renderer: CDP screenshots can take several seconds on
  // software-rendered CI and would otherwise outlast the command under test.
  const liveRead = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('Expected Babylon canvas');
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    await frame();
    const before = canvas.toDataURL();
    let settled = false;
    const started = performance.now();
    const pending = window.__TAURI_INTERNALS__.invoke('get_notes').then((notes) => {
      settled = true;
      return notes;
    });
    await new Promise((done) => setTimeout(done, 350));
    await frame();
    const during = canvas.toDataURL();
    const sampleMs = performance.now() - started;
    const pendingAtSample = !settled;
    const notes = await pending;
    return { pendingAtSample, sampleMs, changed: before !== during,
      totalMs: performance.now() - started, ids: notes.map((note) => note.id) };
  });
  console.log('Native renderer timing:', JSON.stringify(liveRead));
  assert.equal(liveRead.pendingAtSample, true, 'get_notes must still be pending while the scene renders');
  assert.ok(liveRead.sampleMs < 1900, 'Renderer must respond before the delayed command completes');
  assert.equal(liveRead.changed, true, 'Sphere must render changing frames DURING delayed get_notes');
  assert.ok(liveRead.totalMs >= 1900, 'get_notes must have its 2-second delay');
  assert.ok(liveRead.ids.includes(selected.id));
  await page.screenshot({ path: 'artifacts/native/sphere.png', fullPage: true });
  results.push('2-second native get_notes with a live rotating Babylon scene passed');

  await expect.poll(() => nativeMenu('status'), { timeout: 45000 }).toBe('enabled');
  assert.equal(await nativeMenu('create'), 'created');
  await page.getByRole('button', { name: 'Заметки', exact: true }).click();
  await expect(page.locator('.sidebar-label span').last()).toHaveText('05');
  await expect(page.getByRole('button', { name: /Без названия/ })).toHaveCount(1);
  results.push('Real native New Note menu command updates the list from the sphere page');

  assert.ok(process.env.APPDATA, 'Windows app data directory must exist');
  const notesPath = resolve(process.env.APPDATA, 'dev.orbit-notes.native-test', 'notes.json');
  const backupPath = notesPath + '.smoke-backup';
  await rename(notesPath, backupPath);
  let faultDirectory = false;
  try {
    await mkdir(notesPath);
    faultDirectory = true;
    await page.getByRole('textbox', { name: 'Текст заметки', exact: true }).fill('Черновик при ошибке диска');
    closeHelper.stdin.write(String(application.pid) + '\n');
    await expect(page.getByRole('alert').filter({ hasText: 'Окно осталось открытым' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Текст заметки', exact: true })).toBeEnabled();
    await expect(page.getByRole('textbox', { name: 'Текст заметки', exact: true })).toHaveValue('Черновик при ошибке диска');
    assert.equal(application.exitCode, null, 'Failed flush must not close the process');
    await expect.poll(() => nativeMenu('status'), { timeout: 45000,
      message: 'Cancel close must restore the native menu' }).toBe('enabled');
    results.push('Real disk failure keeps the draft/window and restores the native menu after failed close');
  } finally {
    try { if (faultDirectory) await rmdir(notesPath); }
    finally { await rename(backupPath, notesPath); }
  }
  const finalBody = 'Нативная проверка: последний символ сохраняется сразу после ввода 🪐';
  await page.getByRole('textbox', { name: 'Текст заметки', exact: true }).fill(finalBody);
  // No wait for debounce: exercise WM_CLOSE -> Rust prevention -> flush -> Rust exit.
  await finish();
  await launch();
  const reopened = await invoke('get_notes');
  assert.equal(reopened.find((note) => note.id === selected.id)?.body, finalBody);
  results.push('Immediate close handshake and disk persistence after native restart passed');
  await finish();
  await writeFile('artifacts/native/results.json', JSON.stringify({ passed: results }, null, 2));
  console.log(results.join('\n'));
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: 'artifacts/native/failure.png', fullPage: true }).catch(() => undefined);
  throw error;
} finally {
  if (closeHelper && closeHelper.exitCode === null) closeHelper.kill();
  if (application && application.exitCode === null) application.kill();
  if (browser) await browser.close().catch(() => undefined);
}
