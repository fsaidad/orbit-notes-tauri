$ErrorActionPreference = 'Stop'

# Only the process created by native-smoke.mjs is addressed. No title searches.
$taskProcessId = 0
if (-not [int]::TryParse($env:ORBIT_SMOKE_PID, [ref]$taskProcessId) -or $taskProcessId -le 0) {
    throw 'Invalid native smoke process ID'
}
if ($env:ORBIT_SMOKE_ACTION -notin @('status', 'create')) { throw 'Invalid menu action' }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class OrbitSmokeMenu {
    [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetSubMenu(IntPtr menu, int position);
    [DllImport("user32.dll")] public static extern uint GetMenuState(IntPtr menu, uint item, uint flags);
    [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr menu, int position);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr command, IntPtr parameter);
}
'@

$taskProcess = [System.Diagnostics.Process]::GetProcessById($taskProcessId)
$window = $taskProcess.MainWindowHandle
if ($window -eq [IntPtr]::Zero) { throw 'Native main window was not found' }
$menu = [OrbitSmokeMenu]::GetMenu($window)
$fileMenu = [OrbitSmokeMenu]::GetSubMenu($menu, 0)
if ($fileMenu -eq [IntPtr]::Zero) { throw 'Native File menu was not found' }
$state = [OrbitSmokeMenu]::GetMenuState($fileMenu, 0, 0x400)
if ($state -eq [uint32]::MaxValue) { throw 'Native New Note item was not found' }
$enabled = ($state -band 3) -eq 0
if ($env:ORBIT_SMOKE_ACTION -eq 'status') {
    if ($enabled) { [Console]::WriteLine('enabled') } else { [Console]::WriteLine('disabled') }
} else {
    if (-not $enabled) { throw 'Native New Note must be enabled' }
    $command = [OrbitSmokeMenu]::GetMenuItemID($fileMenu, 0)
    if ($command -eq [uint32]::MaxValue) { throw 'Native New Note command was not found' }
    # Dispatch the real native menu command through Muda/Tauri, not a JS event.
    $null = [OrbitSmokeMenu]::SendMessageW($window, 0x111, [IntPtr]([long]$command), [IntPtr]::Zero)
    [Console]::WriteLine('created')
}
