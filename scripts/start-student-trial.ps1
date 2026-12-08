param([string]$NodePath, [string]$SdkRoot = $env:CANGJIE_HOME, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'preview.ps1') -StudentTrial -SdkRoot $SdkRoot -NodePath $NodePath -NoBrowser:$NoBrowser
