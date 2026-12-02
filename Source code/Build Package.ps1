# Build Package.ps1
# Builds "ColourArrangerTrack.package" from the source folder.
# Run: double-click "Build Package.bat" (needs Windows PowerShell 5.1 or later).
# Zip entries are written with forward slashes, as Studio Pro expects.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root   = Split-Path -Parent $MyInvocation.MyCommand.Path
$source = Join-Path $root 'source'
$output = Join-Path $root 'ColourArrangerTrack.package'

if (Test-Path $output) { Remove-Item $output -Force }

$zip = [System.IO.Compression.ZipFile]::Open($output, 'Create')
try {
	$files = Get-ChildItem -Path $source -Recurse -File
	foreach ($file in $files) {
		# Path relative to the source folder, with forward slashes
		$entry = $file.FullName.Substring($source.Length + 1).Replace('\', '/')
		[void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $entry, 'Optimal')
		Write-Host "Added $entry"
	}
}
finally {
	$zip.Dispose()
}
Write-Host "Built $output"
