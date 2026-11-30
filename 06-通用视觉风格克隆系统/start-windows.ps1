$ErrorActionPreference = 'Stop'
$runtime = Join-Path (Get-Location) 'runtime'
$python = Join-Path $runtime 'python.exe'
if (-not (Test-Path -LiteralPath $python)) {
    $version = '3.14.10'
    $checksum = '90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159'
    $temporary = Join-Path ([System.IO.Path]::GetTempPath()) ('style-studio-' + [guid]::NewGuid())
    try {
        New-Item -Path $temporary -ItemType Directory | Out-Null
        $archive = Join-Path $temporary 'runtime.zip'
        Write-Host 'Downloading the official Windows x64 Python runtime for first launch...'
        Invoke-WebRequest -UseBasicParsing -Uri "https://www.python.org/ftp/python/$version/python-$version-embed-amd64.zip" -OutFile $archive
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $checksum) {
            throw 'The Python archive checksum did not match.'
        }
        $staging = Join-Path $temporary 'runtime'
        Expand-Archive -LiteralPath $archive -DestinationPath $staging
        if ((Test-Path -LiteralPath $runtime) -and -not (Test-Path -LiteralPath $python)) {
            throw 'The runtime folder already exists but is incomplete. Extract a fresh copy of the app.'
        }
        if (-not (Test-Path -LiteralPath $runtime)) {
            Move-Item -LiteralPath $staging -Destination $runtime
        }
    } finally {
        Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
    }
}
& $python -u (Join-Path (Get-Location) 'server.py')
exit $LASTEXITCODE
