param(
  [int]$Port = 8765,
  [switch]$NoBrowser
)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Prefix = "http://localhost:$Port/"

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".ico"  = "image/x-icon"
}

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add($Prefix)

try {
  $Listener.Start()
} catch {
  Write-Host "Port $Port is already in use or unavailable. Opening $Prefix ..." -ForegroundColor Yellow
  if (-not $NoBrowser) {
  Start-Process $Prefix
}
  exit 0
}

Write-Host "Sketch Helper running at $Prefix" -ForegroundColor Green
Write-Host "Keep this window open while using the app. Press Ctrl+C to stop." -ForegroundColor DarkGray

if (-not $NoBrowser) {
  Start-Process $Prefix
}

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    $ReqPath = $Context.Request.Url.AbsolutePath.TrimStart('/')
    if ([string]::IsNullOrEmpty($ReqPath)) { $ReqPath = "index.html" }

    $SafePath = Join-Path $Root ($ReqPath -replace '/', '\')
    $FullRoot = [System.IO.Path]::GetFullPath($Root)
    $FullFile = [System.IO.Path]::GetFullPath($SafePath)

    if ($FullFile.StartsWith($FullRoot) -and (Test-Path $FullFile -PathType Leaf)) {
      $Ext = [System.IO.Path]::GetExtension($FullFile).ToLower()
      $Context.Response.ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
      $Bytes = [System.IO.File]::ReadAllBytes($FullFile)
      $Context.Response.ContentLength64 = $Bytes.Length
      $Context.Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    } else {
      $Context.Response.StatusCode = 404
    }
    $Context.Response.OutputStream.Close()
  }
} finally {
  $Listener.Stop()
}
