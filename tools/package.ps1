<#
.SYNOPSIS
    Packages the DreamSDK extension as a .vsix file, with or without Node.js/vsce.

.DESCRIPTION
    If Node.js is installed (npx found in the PATH), the official client is
    used ("npx @vscode/vsce package", files filtered by ".vscodeignore").

    Otherwise, the .vsix is built directly: it is a zip file containing the
    extension in "extension/", plus an "extension.vsixmanifest" and a
    "[Content_Types].xml" file. This produces the same layout as
    "vsce package", for side-loading only (the extension isn't published on
    any marketplace).

    Works with Windows PowerShell 5.1 (.NET Framework 4.5+).

.PARAMETER OutputDirectory
    Folder where the .vsix is written (default: the extension folder).

.PARAMETER OutputFile
    Full path of the .vsix to write, instead of "<OutputDirectory>\<name>-<version>.vsix"
    (e.g. "...\packages\ide\vscode\dreamsdk.vsix" for the DreamSDK Setup).

.PARAMETER NoVsce
    Always use the built-in packager, even if Node.js is installed.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File tools\package.ps1
#>
param(
    [string] $OutputDirectory,
    [string] $OutputFile,
    [switch] $NoVsce
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputDirectory) { $OutputDirectory = $root }

$manifest = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'package.json') | ConvertFrom-Json
$vsixPath = Join-Path $OutputDirectory ("{0}-{1}.vsix" -f $manifest.name, $manifest.version)
if ($OutputFile) {
    $vsixPath = [System.IO.Path]::GetFullPath($OutputFile)
    New-Item -ItemType Directory -Force (Split-Path -Parent $vsixPath) | Out-Null
}

# Official client, if Node.js is installed
$npx = Get-Command 'npx.cmd', 'npx' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($npx -and -not $NoVsce) {
    Write-Host "Node.js detected, packaging with @vscode/vsce..."
    Push-Location $root
    try {
        & $npx.Source --yes '@vscode/vsce' package --no-dependencies --allow-missing-repository --out $vsixPath
        if ($LASTEXITCODE -ne 0) { throw "vsce failed (exit code $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
    Write-Host "Packaged: $vsixPath"
    return
}

# Files of the extension (relative to $root), i.e. everything needed at runtime
$files = @('package.json', 'extension.js', 'README.md', 'LICENSE')
$files += Get-ChildItem -Recurse -File (Join-Path $root 'src'), (Join-Path $root 'resources') |
    ForEach-Object { $_.FullName.Substring($root.Length + 1) }

function ConvertTo-XmlText([string] $Text) {
    return [System.Security.SecurityElement]::Escape($Text)
}

# extension.vsixmanifest
$tags = $manifest.keywords -join ','
$categories = $manifest.categories -join ','
$extensionKind = $manifest.extensionKind -join ','
$vsixManifest = @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="$(ConvertTo-XmlText $manifest.name)" Version="$(ConvertTo-XmlText $manifest.version)" Publisher="$(ConvertTo-XmlText $manifest.publisher)" />
    <DisplayName>$(ConvertTo-XmlText $manifest.displayName)</DisplayName>
    <Description xml:space="preserve">$(ConvertTo-XmlText $manifest.description)</Description>
    <Tags>$(ConvertTo-XmlText $tags)</Tags>
    <Categories>$(ConvertTo-XmlText $categories)</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="$(ConvertTo-XmlText $manifest.engines.vscode)" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="$(ConvertTo-XmlText $extensionKind)" />
      <Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value="" />
      <Property Id="Microsoft.VisualStudio.Services.Links.Learn" Value="$(ConvertTo-XmlText $manifest.homepage)" />
    </Properties>
    <License>extension/LICENSE</License>
    <Icon>extension/$($manifest.icon)</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/$($manifest.icon)" Addressable="true" />
  </Assets>
</PackageManifest>
"@

# [Content_Types].xml: one entry per file extension, overrides for files without extension
$contentTypes = @{
    '.json' = 'application/json'; '.js' = 'application/javascript'; '.md' = 'text/markdown'
    '.png' = 'image/png'; '.txt' = 'text/plain'; '.c' = 'text/plain'; '.cpp' = 'text/plain'
    '.vsixmanifest' = 'text/xml'
}
$defaults = @('.vsixmanifest')
$overrides = @()
foreach ($file in $files) {
    $extension = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
    if ($extension) {
        if ($defaults -notcontains $extension) { $defaults += $extension }
    } else {
        $overrides += '/extension/' + ($file -replace '\\', '/')
    }
}
$typesXml = '<?xml version="1.0" encoding="utf-8"?>' + "`n" +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + "`n"
foreach ($extension in $defaults) {
    $type = $contentTypes[$extension]
    if (-not $type) { $type = 'application/octet-stream' }
    $typesXml += "  <Default Extension=`"$extension`" ContentType=`"$type`" />`n"
}
foreach ($partName in $overrides) {
    $typesXml += "  <Override PartName=`"$(ConvertTo-XmlText $partName)`" ContentType=`"text/plain`" />`n"
}
$typesXml += '</Types>' + "`n"

# Write the archive
if (Test-Path $vsixPath) { Remove-Item $vsixPath }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$zip = [System.IO.Compression.ZipFile]::Open($vsixPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($entry in @(@{ Name = '[Content_Types].xml'; Text = $typesXml }, @{ Name = 'extension.vsixmanifest'; Text = $vsixManifest })) {
        $writer = New-Object System.IO.StreamWriter($zip.CreateEntry($entry.Name).Open(), $utf8)
        try { $writer.Write($entry.Text) } finally { $writer.Dispose() }
    }
    foreach ($file in $files) {
        $entryName = 'extension/' + ($file -replace '\\', '/')
        [void] [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $root $file), $entryName)
    }
} finally {
    $zip.Dispose()
}

Write-Host "Packaged: $vsixPath ($($files.Count) files)"
