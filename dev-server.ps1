param(
    [int]$Port = 4173
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$DataDir = Join-Path $Root 'data'
$StorePath = Join-Path $DataDir 'store.json'

Add-Type -AssemblyName System.Web

function Get-DefaultSeedData {
    $now = [DateTimeOffset]::UtcNow
    $dev1Id = 'dev_sms_01'
    $dev2Id = 'dev_sms_02'

    $dev1 = [ordered]@{
        id         = $dev1Id
        phone      = '+639171048821'
        name       = 'Unit 01 — Field Van'
        notes      = 'SMS Tracker TK103'
        createdAt  = $now.AddDays(-3).ToString('o')
        lastSeenAt = $now.AddMinutes(-14).ToString('o')
        status     = 'active'
    }
    $dev2 = [ordered]@{
        id         = $dev2Id
        phone      = '+639185529044'
        name       = 'Unit 02 — Courier Bike'
        notes      = 'SMS Mini GPS'
        createdAt  = $now.AddDays(-1).ToString('o')
        lastSeenAt = $now.AddMinutes(-42).ToString('o')
        status     = 'active'
    }

    return [ordered]@{
        settings  = [ordered]@{
            apiKey           = 'ongro_live_demo_key_2026'
            requireApiKey    = $false
            autoRegisterSms  = $true
            googleMapsApiKey = ''
        }
        devices   = @($dev1, $dev2)
        locations = @(
            [ordered]@{
                id        = 'loc_seed_01'
                deviceId  = $dev1Id
                phone     = $dev1.phone
                lat       = 14.5995
                lng       = 120.9842
                speed     = 34.5
                battery   = 91
                accuracy  = 8
                source    = 'SMS Webhook'
                rawSms    = 'lat:14.5995 lng:120.9842 speed:34.5 bat:91%'
                note      = 'Manila Central Dispatch'
                timestamp = $now.AddMinutes(-95).ToString('o')
            },
            [ordered]@{
                id        = 'loc_seed_02'
                deviceId  = $dev1Id
                phone     = $dev1.phone
                lat       = 14.5764
                lng       = 121.0851
                speed     = 48.2
                battery   = 88
                accuracy  = 6
                source    = 'SMS Webhook'
                rawSms    = 'https://maps.google.com/?q=14.5764,121.0851'
                note      = 'Pasig Corridor Checkpoint'
                timestamp = $now.AddMinutes(-48).ToString('o')
            },
            [ordered]@{
                id        = 'loc_seed_03'
                deviceId  = $dev1Id
                phone     = $dev1.phone
                lat       = 14.5761
                lng       = 121.1753
                speed     = 22.0
                battery   = 85
                accuracy  = 5
                source    = 'REST API'
                rawSms    = 'lat:14.5761, lng:121.1753, speed:22.0, bat:85%'
                note      = 'Antipolo Yard Arrival'
                timestamp = $now.AddMinutes(-14).ToString('o')
            },
            [ordered]@{
                id        = 'loc_seed_04'
                deviceId  = $dev2Id
                phone     = $dev2.phone
                lat       = 14.5547
                lng       = 121.0244
                speed     = 29.4
                battery   = 76
                accuracy  = 10
                source    = 'SMS Webhook'
                rawSms    = 'Lat:14.5547 Long:121.0244 Speed:29.4km/h'
                note      = 'Makati CBD Dropoff'
                timestamp = $now.AddMinutes(-42).ToString('o')
            }
        )
    }
}

function Read-Store {
    if (-not (Test-Path $StorePath)) {
        $seed = Get-DefaultSeedData
        Write-Store $seed
        return $seed
    }
    $raw = Get-Content -Path $StorePath -Raw -Encoding UTF8
    $parsed = $raw | ConvertFrom-Json
    # Ensure arrays stay PowerShell ArrayLists for easy mutation
    $devices = New-Object System.Collections.ArrayList
    foreach ($d in @($parsed.devices)) { [void]$devices.Add($d) }
    $locations = New-Object System.Collections.ArrayList
    foreach ($l in @($parsed.locations)) { [void]$locations.Add($l) }
    return [ordered]@{
        settings  = $parsed.settings
        devices   = $devices
        locations = $locations
    }
}

function Write-Store($Store) {
    if (-not (Test-Path $DataDir)) {
        New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    }
    $json = $Store | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($StorePath, $json, [System.Text.UTF8Encoding]::new($false))
}

function Normalize-Phone([string]$InputPhone) {
    if ([string]::IsNullOrWhiteSpace($InputPhone)) { return '' }
    $digits = [regex]::Replace($InputPhone.Trim(), '\D', '')
    if ($digits.Length -lt 7 -or $digits.Length -gt 15) { return '' }
    return '+' + $digits
}

function Test-ValidCoordinate($Lat, $Lng) {
    if ($null -eq $Lat -or $null -eq $Lng) { return $false }
    return ($Lat -ge -90 -and $Lat -le 90 -and $Lng -ge -180 -and $Lng -le 180)
}

function Parse-SmsPayload([string]$Text) {
    if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
    $cleaned = $Text.Trim()
    $lat = $null
    $lng = $null

    $mapsMatch = [regex]::Match($cleaned, '(?:[?&](?:q|query|ll)=|@)(?:loc:)?(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)', 'IgnoreCase')
    if ($mapsMatch.Success) {
        $lat = [double]::Parse($mapsMatch.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture)
        $lng = [double]::Parse($mapsMatch.Groups[2].Value, [System.Globalization.CultureInfo]::InvariantCulture)
    }

    if ($null -eq $lat -or $null -eq $lng) {
        $latMatch = [regex]::Match($cleaned, '\b(?:lat|latitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)', 'IgnoreCase')
        $lngMatch = [regex]::Match($cleaned, '\b(?:lng|lon|long|longitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)', 'IgnoreCase')
        if ($latMatch.Success -and $lngMatch.Success) {
            $lat = [double]::Parse($latMatch.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture)
            $lng = [double]::Parse($lngMatch.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture)
        }
    }

    if ($null -eq $lat -or $null -eq $lng) {
        $pairMatch = [regex]::Match($cleaned, '(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})')
        if ($pairMatch.Success) {
            $lat = [double]::Parse($pairMatch.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture)
            $lng = [double]::Parse($pairMatch.Groups[2].Value, [System.Globalization.CultureInfo]::InvariantCulture)
        }
    }

    if (-not (Test-ValidCoordinate $lat $lng)) { return $null }

    $speedMatch = [regex]::Match($cleaned, '\b(?:speed|spd)\s*[:=]\s*(\d+(?:\.\d+)?)', 'IgnoreCase')
    $batMatch = [regex]::Match($cleaned, '\b(?:bat|battery|pwr)\s*[:=]\s*(\d{1,3})', 'IgnoreCase')
    $accMatch = [regex]::Match($cleaned, '\b(?:acc|accuracy)\s*[:=]\s*(\d+(?:\.\d+)?)', 'IgnoreCase')

    return [ordered]@{
        lat      = [Math]::Round($lat, 6)
        lng      = [Math]::Round($lng, 6)
        speed    = $(if ($speedMatch.Success) { [double]::Parse($speedMatch.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture) } else { $null })
        battery  = $(if ($batMatch.Success) { [Math]::Min(100, [Math]::Max(0, [int]$batMatch.Groups[1].Value)) } else { $null })
        accuracy = $(if ($accMatch.Success) { [double]::Parse($accMatch.Groups[1].Value, [System.Globalization.CultureInfo]::InvariantCulture) } else { $null })
    }
}

function New-ShortId([string]$Prefix) {
    $hex = ([Guid]::NewGuid().ToString('N')).Substring(0, 8)
    return "${Prefix}_${hex}"
}

function Send-JsonResponse($Response, [int]$StatusCode, $Payload) {
    $Response.StatusCode = $StatusCode
    $Response.ContentType = 'application/json; charset=utf-8'
    $Response.Headers['Access-Control-Allow-Origin'] = '*'
    $Response.Headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
    $Response.Headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-API-Key'
    $json = $Payload | ConvertTo-Json -Depth 6
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

function Read-RequestBody($Request) {
    if (-not $Request.HasEntityBody) { return @{} }
    $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
    $raw = $reader.ReadToEnd()
    $reader.Close()
    if ([string]::IsNullOrWhiteSpace($raw)) { return @{} }
    $ct = ($Request.ContentType + '').ToLowerInvariant()
    if ($ct.Contains('application/x-www-form-urlencoded')) {
        $nvc = [System.Web.HttpUtility]::ParseQueryString($raw)
        $obj = @{}
        foreach ($key in $nvc.AllKeys) {
            if ($key) { $obj[$key] = $nvc[$key] }
        }
        return $obj
    }
    try {
        return ($raw | ConvertFrom-Json)
    } catch {
        return @{ rawText = $raw }
    }
}

function Get-Prop($Obj, [string[]]$Names) {
    foreach ($n in $Names) {
        if ($Obj -is [hashtable] -and $Obj.ContainsKey($n) -and $null -ne $Obj[$n]) {
            return $Obj[$n]
        }
        if ($null -ne $Obj.PSObject.Properties[$n] -and $null -ne $Obj.$n) {
            return $Obj.$n
        }
    }
    return $null
}

$MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.ico'  = 'image/x-icon'
}

$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:${Port}/"
$listener.Prefixes.Add($prefix)
$listener.Start()
Write-Host "OnGro GPS local server listening at $prefix"

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        try {
            $pathname = $req.Url.AbsolutePath.TrimEnd('/')
            if ([string]::IsNullOrEmpty($pathname)) { $pathname = '/' }
            $method = $req.HttpMethod.ToUpperInvariant()

            if ($pathname.StartsWith('/api/')) {
                if ($method -eq 'OPTIONS') {
                    Send-JsonResponse $res 200 @{ ok = $true }
                    continue
                }
                $store = Read-Store

                if ($pathname -eq '/api/health' -and $method -eq 'GET') {
                    Send-JsonResponse $res 200 @{
                        ok             = $true
                        service        = 'OnGro GPS API (PowerShell Local Server)'
                        devicesCount   = $store.devices.Count
                        locationsCount = $store.locations.Count
                        timestamp      = [DateTimeOffset]::UtcNow.ToString('o')
                    }
                    continue
                }

                if ($pathname -eq '/api/settings') {
                    if ($method -eq 'GET') {
                        Send-JsonResponse $res 200 @{ ok = $true; settings = $store.settings }
                        continue
                    }
                    if ($method -eq 'POST' -or $method -eq 'PUT') {
                        $body = Read-RequestBody $req
                        $reqKey = Get-Prop $body @('requireApiKey')
                        if ($null -ne $reqKey) { $store.settings.requireApiKey = [bool]$reqKey }
                        $autoReg = Get-Prop $body @('autoRegisterSms')
                        if ($null -ne $autoReg) { $store.settings.autoRegisterSms = [bool]$autoReg }
                        $gKey = Get-Prop $body @('googleMapsApiKey')
                        if ($null -ne $gKey) { $store.settings.googleMapsApiKey = ([string]$gKey).Trim() }
                        $rot = Get-Prop $body @('rotateApiKey')
                        if ($rot -eq $true) { $store.settings.apiKey = 'ongro_' + ([Guid]::NewGuid().ToString('N')).Substring(0, 20) }
                        Write-Store $store
                        Send-JsonResponse $res 200 @{ ok = $true; settings = $store.settings }
                        continue
                    }
                }

                if ($store.settings.requireApiKey) {
                    $hdrKey = $req.Headers['X-API-Key']
                    $authHdr = $req.Headers['Authorization']
                    $bearer = $(if ($authHdr -and $authHdr.StartsWith('Bearer ')) { $authHdr.Substring(7).Trim() } else { '' })
                    $cand = $(if ($hdrKey) { $hdrKey } else { $bearer })
                    if ($cand -ne $store.settings.apiKey) {
                        Send-JsonResponse $res 401 @{ ok = $false; error = 'Unauthorized: invalid or missing X-API-Key header.' }
                        continue
                    }
                }

                if ($pathname -eq '/api/devices') {
                    if ($method -eq 'GET') {
                        Send-JsonResponse $res 200 @{ ok = $true; devices = @($store.devices) }
                        continue
                    }
                    if ($method -eq 'POST') {
                        $body = Read-RequestBody $req
                        $phone = Normalize-Phone ([string](Get-Prop $body @('phone', 'smsNumber', 'number')))
                        if (-not $phone) {
                            Send-JsonResponse $res 400 @{ ok = $false; error = 'Valid SMS phone number is required (7 to 15 digits, e.g., +639171234567).' }
                            continue
                        }
                        $existing = $store.devices | Where-Object { $_.phone -eq $phone } | Select-Object -First 1
                        if ($existing) {
                            Send-JsonResponse $res 409 @{ ok = $false; error = "SMS number $phone is already registered."; device = $existing }
                            continue
                        }
                        $nameVal = ([string](Get-Prop $body @('name'))).Trim()
                        $notesVal = ([string](Get-Prop $body @('notes'))).Trim()
                        $device = [ordered]@{
                            id         = New-ShortId 'dev'
                            phone      = $phone
                            name       = $(if ($nameVal) { $nameVal } else { "GPS $phone" })
                            notes      = $notesVal
                            createdAt  = [DateTimeOffset]::UtcNow.ToString('o')
                            lastSeenAt = $null
                            status     = 'waiting'
                        }
                        $store.devices.Insert(0, $device)
                        Write-Store $store
                        Send-JsonResponse $res 201 @{ ok = $true; device = $device }
                        continue
                    }
                    if ($method -eq 'DELETE') {
                        $q = [System.Web.HttpUtility]::ParseQueryString($req.Url.Query)
                        $phoneParam = Normalize-Phone $q['phone']
                        if (-not $phoneParam) {
                            Send-JsonResponse $res 400 @{ ok = $false; error = 'Provide device id in path or ?phone= query.' }
                            continue
                        }
                        $target = $store.devices | Where-Object { $_.phone -eq $phoneParam } | Select-Object -First 1
                        if (-not $target) {
                            Send-JsonResponse $res 404 @{ ok = $false; error = 'SMS GPS device not found.' }
                            continue
                        }
                        [void]$store.devices.Remove($target)
                        if ($q['deleteLogs'] -eq 'true') {
                            $keep = @($store.locations | Where-Object { $_.deviceId -ne $target.id })
                            $store.locations = New-Object System.Collections.ArrayList
                            foreach ($k in $keep) { [void]$store.locations.Add($k) }
                        }
                        Write-Store $store
                        Send-JsonResponse $res 200 @{ ok = $true; deletedPhone = $phoneParam }
                        continue
                    }
                }

                if ($pathname.StartsWith('/api/devices/') -and $method -eq 'DELETE') {
                    $deviceId = $pathname.Substring('/api/devices/'.Length)
                    $target = $store.devices | Where-Object { $_.id -eq $deviceId } | Select-Object -First 1
                    if (-not $target) {
                        Send-JsonResponse $res 404 @{ ok = $false; error = 'Device not found.' }
                        continue
                    }
                    [void]$store.devices.Remove($target)
                    $q = [System.Web.HttpUtility]::ParseQueryString($req.Url.Query)
                    if ($q['deleteLogs'] -ne 'false') {
                        $keep = @($store.locations | Where-Object { $_.deviceId -ne $deviceId })
                        $store.locations = New-Object System.Collections.ArrayList
                        foreach ($k in $keep) { [void]$store.locations.Add($k) }
                    }
                    Write-Store $store
                    Send-JsonResponse $res 200 @{ ok = $true; deletedId = $deviceId; phone = $target.phone }
                    continue
                }

                if ($pathname -eq '/api/locations') {
                    if ($method -eq 'GET') {
                        $q = [System.Web.HttpUtility]::ParseQueryString($req.Url.Query)
                        $items = @($store.locations)
                        if ($q['deviceId']) { $items = @($items | Where-Object { $_.deviceId -eq $q['deviceId'] }) }
                        $qPhone = Normalize-Phone $q['phone']
                        if ($qPhone) { $items = @($items | Where-Object { $_.phone -eq $qPhone }) }
                        $items = @($items | Sort-Object -Property { [DateTimeOffset]::Parse($_.timestamp) } -Descending)
                        $lim = 200
                        if ($q['limit'] -and [int]::TryParse($q['limit'], [ref]$lim)) { }
                        if ($items.Count -gt $lim) { $items = $items[0..($lim - 1)] }
                        Send-JsonResponse $res 200 @{ ok = $true; locations = @($items) }
                        continue
                    }
                    if ($method -eq 'POST') {
                        $body = Read-RequestBody $req
                        $phone = Normalize-Phone ([string](Get-Prop $body @('phone', 'smsNumber', 'From')))
                        $rawLat = Get-Prop $body @('lat')
                        $rawLng = Get-Prop $body @('lng', 'lon')
                        $lat = $null; $lng = $null
                        if ($null -ne $rawLat) { $lat = [double]$rawLat }
                        if ($null -ne $rawLng) { $lng = [double]$rawLng }
                        if (-not $phone) {
                            Send-JsonResponse $res 400 @{ ok = $false; error = 'Valid phone / SMS number is required.' }
                            continue
                        }
                        if (-not (Test-ValidCoordinate $lat $lng)) {
                            Send-JsonResponse $res 400 @{ ok = $false; error = 'Valid numeric lat and lng are required.' }
                            continue
                        }
                        $device = $store.devices | Where-Object { $_.phone -eq $phone } | Select-Object -First 1
                        if (-not $device -and $store.settings.autoRegisterSms) {
                            $dName = ([string](Get-Prop $body @('deviceName'))).Trim()
                            $device = [ordered]@{
                                id         = New-ShortId 'dev'
                                phone      = $phone
                                name       = $(if ($dName) { $dName } else { "SMS Device $($phone.Substring([Math]::Max(0, $phone.Length - 4)))" })
                                notes      = 'Auto-registered via SMS/API'
                                createdAt  = [DateTimeOffset]::UtcNow.ToString('o')
                                lastSeenAt = $null
                                status     = 'active'
                            }
                            $store.devices.Insert(0, $device)
                        }
                        if (-not $device) {
                            Send-JsonResponse $res 404 @{ ok = $false; error = "Device with SMS number $phone is not registered." }
                            continue
                        }
                        $ts = [DateTimeOffset]::UtcNow.ToString('o')
                        $spd = Get-Prop $body @('speed')
                        $bat = Get-Prop $body @('battery')
                        $acc = Get-Prop $body @('accuracy')
                        $src = [string](Get-Prop $body @('source'))
                        $rawSms = [string](Get-Prop $body @('rawSms'))
                        $note = ([string](Get-Prop $body @('note'))).Trim()
                        $entry = [ordered]@{
                            id        = New-ShortId 'loc'
                            deviceId  = $device.id
                            phone     = $device.phone
                            lat       = [Math]::Round($lat, 6)
                            lng       = [Math]::Round($lng, 6)
                            speed     = $(if ($null -ne $spd) { [double]$spd } else { $null })
                            battery   = $(if ($null -ne $bat) { [int]$bat } else { $null })
                            accuracy  = $(if ($null -ne $acc) { [double]$acc } else { $null })
                            source    = $(if ($src) { $src } else { 'REST API' })
                            rawSms    = $(if ($rawSms) { $rawSms } else { "API lat:$($lat) lng:$($lng)" })
                            note      = $note
                            timestamp = $ts
                        }
                        $device.lastSeenAt = $ts
                        $device.status = 'active'
                        $store.locations.Insert(0, $entry)
                        Write-Store $store
                        Send-JsonResponse $res 201 @{
                            ok            = $true
                            location      = $entry
                            googleMapsUrl = "https://www.google.com/maps/search/?api=1&query=$($entry.lat),$($entry.lng)"
                        }
                        continue
                    }
                }

                if ($pathname.StartsWith('/api/locations/') -and $method -eq 'DELETE') {
                    $locId = $pathname.Substring('/api/locations/'.Length)
                    $target = $store.locations | Where-Object { $_.id -eq $locId } | Select-Object -First 1
                    if (-not $target) {
                        Send-JsonResponse $res 404 @{ ok = $false; error = 'Location log not found.' }
                        continue
                    }
                    [void]$store.locations.Remove($target)
                    Write-Store $store
                    Send-JsonResponse $res 200 @{ ok = $true; deletedId = $locId }
                    continue
                }

                if ($pathname -eq '/api/sms/webhook' -and $method -eq 'POST') {
                    $body = Read-RequestBody $req
                    $phone = Normalize-Phone ([string](Get-Prop $body @('phone', 'from', 'From', 'sender', 'smsNumber')))
                    $smsText = [string](Get-Prop $body @('message', 'body', 'Body', 'text', 'sms', 'rawText'))
                    if (-not $phone) {
                        Send-JsonResponse $res 400 @{ ok = $false; error = 'Missing sender SMS number.' }
                        continue
                    }
                    $parsed = Parse-SmsPayload $smsText
                    if (-not $parsed) {
                        Send-JsonResponse $res 422 @{ ok = $false; error = 'Could not extract GPS coordinates from SMS body.'; receivedText = $smsText }
                        continue
                    }
                    $device = $store.devices | Where-Object { $_.phone -eq $phone } | Select-Object -First 1
                    if (-not $device -and $store.settings.autoRegisterSms) {
                        $dName = ([string](Get-Prop $body @('deviceName'))).Trim()
                        $device = [ordered]@{
                            id         = New-ShortId 'dev'
                            phone      = $phone
                            name       = $(if ($dName) { $dName } else { "SMS Device $($phone.Substring([Math]::Max(0, $phone.Length - 4)))" })
                            notes      = 'Auto-registered via SMS Webhook'
                            createdAt  = [DateTimeOffset]::UtcNow.ToString('o')
                            lastSeenAt = $null
                            status     = 'active'
                        }
                        $store.devices.Insert(0, $device)
                    }
                    if (-not $device) {
                        Send-JsonResponse $res 404 @{ ok = $false; error = "SMS number $phone is not registered." }
                        continue
                    }
                    $ts = [DateTimeOffset]::UtcNow.ToString('o')
                    $note = ([string](Get-Prop $body @('note'))).Trim()
                    $entry = [ordered]@{
                        id        = New-ShortId 'loc'
                        deviceId  = $device.id
                        phone     = $device.phone
                        lat       = $parsed.lat
                        lng       = $parsed.lng
                        speed     = $parsed.speed
                        battery   = $parsed.battery
                        accuracy  = $parsed.accuracy
                        source    = 'SMS Webhook'
                        rawSms    = $smsText.Trim()
                        note      = $note
                        timestamp = $ts
                    }
                    $device.lastSeenAt = $ts
                    $device.status = 'active'
                    $store.locations.Insert(0, $entry)
                    Write-Store $store
                    Send-JsonResponse $res 201 @{
                        ok            = $true
                        parsed        = $parsed
                        device        = $device
                        location      = $entry
                        googleMapsUrl = "https://www.google.com/maps/search/?api=1&query=$($entry.lat),$($entry.lng)"
                    }
                    continue
                }

                Send-JsonResponse $res 404 @{ ok = $false; error = "Unknown API route: $method $pathname" }
                continue
            }

            # Static files
            $relPath = $(if ($pathname -eq '/') { 'index.html' } else { $pathname.TrimStart('/') -replace '/', '\' })
            $fullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $relPath))
            if (-not $fullPath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $fullPath -PathType Leaf)) {
                $res.StatusCode = 404
                $bytes = [System.Text.Encoding]::UTF8.GetBytes('Not Found')
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
                $res.OutputStream.Close()
                continue
            }

            $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
            $res.StatusCode = 200
            $res.ContentType = $(if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { 'application/octet-stream' })
            $fileBytes = [System.IO.File]::ReadAllBytes($fullPath)
            $res.ContentLength64 = $fileBytes.Length
            $res.OutputStream.Write($fileBytes, 0, $fileBytes.Length)
            $res.OutputStream.Close()
        } catch {
            try {
                Send-JsonResponse $res 500 @{ ok = $false; error = $_.Exception.Message }
            } catch {}
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
