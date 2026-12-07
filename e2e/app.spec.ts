import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('sphere preferences survive a fresh page and reject invalid stored values', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await page.locator('#custom-color').fill('#9467df');
  await page.locator('#sphere-size').press('End');
  await page.locator('#auto-rotate').uncheck();
  const fresh = await context.newPage();
  await fresh.goto('/');
  await fresh.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(fresh.locator('#custom-color')).toHaveValue('#9467df');
  await expect(fresh.locator('#sphere-size')).toHaveValue('1.5');
  await expect(fresh.locator('#auto-rotate')).not.toBeChecked();
  await fresh.evaluate(() => {
    localStorage.setItem('orbit.sphere.color.v1', JSON.stringify('invalid'));
    localStorage.setItem('orbit.sphere.size.v1', '999');
    localStorage.setItem('orbit.sphere.rotate.v1', '{broken');
  });
  await fresh.reload();
  await fresh.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(fresh.locator('#custom-color')).toHaveValue('#3565f4');
  await expect(fresh.locator('#sphere-size')).toHaveValue('1');
  await expect(fresh.locator('#auto-rotate')).toBeChecked();
});

test('editor retains text, selection and selected note across saves and page changes', async ({ page }) => {
  await page.goto('/');
  const body = page.getByRole('textbox', { name: 'Текст заметки', exact: true });
  await expect(body).toBeVisible();
  await body.fill('Альфа. Последние символы 🪐');
  await body.press('Home');
  await body.press('ArrowRight');
  const caret = await body.evaluate((element) => (element as HTMLTextAreaElement).selectionStart);
  await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
  expect(await body.evaluate((element) => (element as HTMLTextAreaElement).selectionStart)).toBe(caret);
  await expect(body).toHaveValue('Альфа. Последние символы 🪐');
  await page.getByRole('button', { name: /План на неделю/ }).click();
  await body.fill('Бета');
  await page.getByRole('button', { name: /Идеи для проекта/ }).click();
  await expect(body).toHaveValue('Альфа. Последние символы 🪐');
  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Настройки сферы' })).toBeVisible();
  await page.getByRole('button', { name: 'Заметки', exact: true }).click();
  await expect(body).toHaveValue('Альфа. Последние символы 🪐');
  await page.getByRole('button', { name: /План на неделю/ }).click();
  await expect(body).toHaveValue('Бета');
});

test('note creation and deletion update the visible list', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Заголовок', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Новая заметка', exact: true }).click();
  await page.getByRole('textbox', { name: 'Заголовок', exact: true }).fill('Проверка CRUD');
  await page.getByRole('textbox', { name: 'Текст заметки', exact: true }).fill('Создано из интерфейса');
  await expect(page.getByRole('button', { name: /Проверка CRUD/ })).toBeVisible();
  await page.getByRole('button', { name: 'Удалить заметку', exact: true }).click();
  await expect(page.getByRole('button', { name: /Проверка CRUD/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Заголовок', exact: true })).toBeVisible();
});

test('a background save failure remains visible on another note and on the sphere page', async ({ page }) => {
  // Fault only the browser demo's transformed API module. No product hooks or
  // private controller fields are needed to exercise real editor actions.
  await page.route(/\/src\/api\/demo\.ts(?:\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const injected = source.replace(/async updateNote\(id,\s*input\)\s*\{/, '$& throw new Error("ReviewDiskFull");');
    expect(injected).not.toBe(source);
    await route.fulfill({ response, body: injected });
  });
  await page.goto('/');
  const body = page.getByRole('textbox', { name: 'Текст заметки', exact: true });
  await expect(body).toBeVisible();
  await body.fill('Ценный черновик при ошибке диска');
  await page.getByRole('button', { name: /План на неделю/ }).click();
  const failure = page.getByRole('alert').filter({ hasText: 'ReviewDiskFull' });
  await expect(failure).toBeVisible();
  await expect(failure).toContainText('Идеи для проекта');
  await expect(page.getByRole('button', { name: /Идеи для проекта/ })
    .getByRole('img', { name: 'Ошибка сохранения', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Настройки сферы' })).toBeVisible();
  await expect(failure).toBeVisible();
  await page.getByRole('button', { name: 'Заметки', exact: true }).click();
  await page.getByRole('button', { name: /Идеи для проекта/ }).click();
  await expect(body).toHaveValue('Ценный черновик при ошибке диска');
  await expect(page.locator('.inline-error')).toContainText('ReviewDiskFull');
});

test('3D is usable during loading and settings preserve the existing canvas', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  const canvas = page.getByRole('region', { name: '3D-сцена' }).locator('canvas');
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const original = await canvas.elementHandle();
  expect(original).not.toBeNull();
  await page.getByRole('button', { name: 'Фиолетовый', exact: true }).click();
  const sizeSlider = page.getByRole('slider', { name: 'Размер', exact: true });
  await sizeSlider.press('End');
  for (let step = 0; step < 5; step++) await sizeSlider.press('ArrowLeft');
  await page.getByRole('switch', { name: 'Автовращение', exact: true }).uncheck();
  expect(await canvas.evaluate((element, other) => element === other, original)).toBe(true);
  await expect(page.getByText('125%', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 850, height: 650 });
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: 'Заметки', exact: true }).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Заголовок', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Фиолетовый', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('switch', { name: 'Автовращение', exact: true })).not.toBeChecked();
  await expect(page.getByText('125%', { exact: true })).toBeVisible();
  for (let iteration = 0; iteration < 6; iteration++) {
    await page.getByRole('button', { name: 'Заметки', exact: true }).click();
    await expect(page.locator('canvas')).toHaveCount(0);
    await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
    await expect(page.locator('canvas')).toHaveCount(1);
  }
  expect(errors).toEqual([]);
});

test('capture the implemented notes and sphere screens', async ({ page }) => {
  await mkdir('artifacts/screenshots', { recursive: true });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Текст заметки', exact: true })).toBeVisible();
  await page.screenshot({ path: 'artifacts/screenshots/notes.png', fullPage: true });
  await page.getByRole('button', { name: '3D-сфера', exact: true }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  await page.screenshot({ path: 'artifacts/screenshots/sphere.png', fullPage: true });
});
