$ErrorActionPreference = 'Stop'

# Compile once before the GUI starts, then serve only the test's own PIDs.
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

function Invoke-OrbitSmokeAction([int]$taskProcessId, [string]$taskAction) {
    $taskProcess = [System.Diagnostics.Process]::GetProcessById($taskProcessId)
    if ($taskAction -eq 'close') {
        if (-not $taskProcess.CloseMainWindow()) { throw 'Native main window was not found' }
        return 'sent'
    }
    $window = $taskProcess.MainWindowHandle
    if ($window -eq [IntPtr]::Zero) { throw 'Native main window was not found' }
    $menu = [OrbitSmokeMenu]::GetMenu($window)
    $fileMenu = [OrbitSmokeMenu]::GetSubMenu($menu, 0)
    if ($fileMenu -eq [IntPtr]::Zero) { throw 'Native File menu was not found' }
    $state = [OrbitSmokeMenu]::GetMenuState($fileMenu, 0, 0x400)
    if ($state -eq [uint32]::MaxValue) { throw 'Native New Note item was not found' }
    $enabled = ($state -band 3) -eq 0
    if ($taskAction -eq 'status') {
        if ($enabled) { return 'enabled' } else { return 'disabled' }
    }
    if (-not $enabled) { throw 'Native New Note must be enabled' }
    $command = [OrbitSmokeMenu]::GetMenuItemID($fileMenu, 0)
    if ($command -eq [uint32]::MaxValue) { throw 'Native New Note command was not found' }
    # Dispatch the real native menu command through Muda/Tauri, not a JS event.
    $null = [OrbitSmokeMenu]::SendMessageW($window, 0x111, [IntPtr]([long]$command), [IntPtr]::Zero)
    return 'created'
}

[Console]::WriteLine('ready')
[Console]::Out.Flush()
while ($null -ne ($taskLine = [Console]::ReadLine())) {
    $parts = $taskLine.Split(' ', [StringSplitOptions]::RemoveEmptyEntries)
    $taskProcessId = 0
    if ($parts.Count -ne 2 -or -not [int]::TryParse($parts[0], [ref]$taskProcessId) -or $taskProcessId -le 0) {
        throw 'Invalid native smoke process ID'
    }
    if ($parts[1] -notin @('status', 'create', 'close')) { throw 'Invalid native action' }
    $response = Invoke-OrbitSmokeAction $taskProcessId $parts[1]
    [Console]::WriteLine($response)
    [Console]::Out.Flush()
}
