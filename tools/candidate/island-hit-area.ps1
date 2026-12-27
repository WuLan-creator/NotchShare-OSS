# Read only the hit region of the hidden test window identified by Electron.
param([Parameter(Mandatory)][long]$WindowHandle)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class IslandHitArea {
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left,Top,Right,Bottom; }
    [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr window, IntPtr dest);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int left,int top,int right,int bottom);
    [DllImport("gdi32.dll")] static extern int GetRgnBox(IntPtr region, out Rect area);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);
    public static string Measure(long handle) {
        IntPtr region=CreateRectRgn(0,0,0,0);
        try {
            Rect area;
            if (GetWindowRgn(new IntPtr(handle),region)<2 || GetRgnBox(region,out area)<2)
                throw new Exception("No non-empty island hit region");
            return (area.Right-area.Left)+","+(area.Bottom-area.Top);
        } finally { DeleteObject(region); }
    }
}
"@
[IslandHitArea]::Measure($WindowHandle)
