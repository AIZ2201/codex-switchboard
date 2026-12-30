param([string]$HomePath,[string]$Action,[string]$LoginDir,[string]$Expected,[string]$Target)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$enc=New-Object Text.UTF8Encoding($false,$true)
$active=Join-Path $HomePath 'auth.json'
$vault=Join-Path $HomePath 'codex-global-switch.dpapi'
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
function Identify-Login([string]$raw) {
    $t=($raw | ConvertFrom-Json).tokens
    if (!$t.refresh_token -or !$t.access_token -or !$t.id_token) {throw 'format'}
    $part=$t.id_token.Split('.')[1].Replace('-','+').Replace('_','/')
    $part=$part.PadRight($part.Length+((4-$part.Length%4)%4),'=')
    $claims=$enc.GetString([Convert]::FromBase64String($part)) | ConvertFrom-Json
    if (!$claims.sub) {throw 'format'}
    return $claims.sub
}
function Write-Atomic([string]$file,[byte[]]$data) {
    $tmp=$file+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    try {
        [IO.File]::WriteAllBytes($tmp,$data)
        if ([IO.File]::Exists($file)) {
            [IO.File]::Replace($tmp,$file,[System.Management.Automation.Language.NullString]::Value)
        } else { [IO.File]::Move($tmp,$file) }
    } finally { if ([IO.File]::Exists($tmp)) {[IO.File]::Delete($tmp)} }
}
function Get-Stamp([string]$value) {
    $sha=[Security.Cryptography.SHA256]::Create()
    try {return [Convert]::ToBase64String($sha.ComputeHash($enc.GetBytes($value)))}
    finally {$sha.Dispose()}
}
function Save-Vault {
    $bytes=$enc.GetBytes(($state | ConvertTo-Json -Compress))
    Write-Atomic $vault ([Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope))
}
function Get-PinHome([string]$letter) {
    $hash=[Convert]::FromBase64String((Get-Stamp ([IO.Path]::GetFullPath($HomePath).TrimEnd('\').ToLowerInvariant())))
    $key=[BitConverter]::ToString($hash,0,8).Replace('-','').ToLowerInvariant()
    return Join-Path $env:LOCALAPPDATA "CodexWindowAccounts\$key\$letter\home"
}

# Check each parent, including a junction hiding an otherwise ordinary home.
function Assert-SlotPath([string]$dir) {
    for ($i=0;$i -lt 4;$i++) {
        if (Test-Path -LiteralPath $dir) {
            $item=Get-Item -Force -LiteralPath $dir
            if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'changed'}
        }
        $dir=Split-Path -Parent $dir
    }
}
function Assert-NotInUse([string]$dir) {
    if (![IO.Directory]::Exists($dir)) {return}
    foreach ($file in [IO.Directory]::EnumerateFiles($dir,'switchboard-*.window')) {
        if ([IO.Path]::GetFileName($file) -cmatch '^switchboard-(\d+)\.window$') {
            if (Get-Process -Id ([int]$Matches[1]) -ErrorAction SilentlyContinue) {throw 'inuse'}
        }
    }
}
$locks=@()
try {
    foreach($name in 'codex-global-switch.lock','auth.lock','auth.json.lock'){
        $locks+=[IO.File]::Open((Join-Path $HomePath $name),'OpenOrCreate','ReadWrite','None')
    }
    $raw=[IO.File]::ReadAllText($active,$enc)
    $id=Identify-Login $raw
    $state=[pscustomobject]@{A=$raw;revision=''}
    $slots=@('A')
    $slot='A'
    if ([IO.File]::Exists($vault)) {
        $plain=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($vault),$null,$scope)
        $state=$enc.GetString($plain) | ConvertFrom-Json
        $slots=@($state.psobject.Properties.Name | Where-Object {$_ -cmatch '^[A-Z]$'} | Sort-Object)
        $slot=$null
        foreach($key in $slots){
            if ((Identify-Login $state.$key) -ceq $id) {$slot=$key;break}
        }
        if (!$slot) {throw 'unknown'}
    }
    if ($Action -eq 'list') {Write-Output (($slots -join '')+'|');return}
    if ($Action -eq 'reuse' -or $Action -eq 'sync' -or $Action -eq 'switch') {

        if ($Action -eq 'switch') {
            if ($Expected -cne ($slot+'|'+$state.revision)) {throw 'changed'}
            if (!$Target) {$Target=$slots | Where-Object {$_ -cne $slot} | Select-Object -First 1}
            if ($Target -cnotin $slots -or $Target -ceq $slot) {throw 'changed'}
            $letters=@($slot,$Target)
        } else {
            if ($Expected -cnotin $slots) {throw 'wrongslot'}
            $letters=@($Expected)
        }
        foreach($letter in $letters) {
            $dir=Get-PinHome $letter
            $file=Join-Path $dir 'auth.json'
            $marker=Join-Path $dir 'codex-switch.sync'
            if ($Action -ne 'reuse' -and ![IO.File]::Exists($marker)) {continue}
            if (!(Test-Path -LiteralPath $dir -PathType Container)) {throw 'changed'}
            $parent=$dir
            for($i=0;$i -lt 4;$i++){
                if ((Get-Item -LiteralPath $parent -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'changed'}
                $parent=Split-Path -Parent $parent
            }
            foreach($name in 'auth.lock','auth.json.lock'){
                $locks+=[IO.File]::Open((Join-Path $dir $name),'OpenOrCreate','ReadWrite','None')
            }
            $globalRaw=if($letter -eq $slot){$raw}else{$state.$letter}
            $baseHash=Get-Stamp $globalRaw
            if (![IO.File]::Exists($file)) {
                if ($Action -ne 'reuse') {continue}
                if ([IO.File]::Exists($marker)) {throw 'signedout'}
                Write-Atomic $file ($enc.GetBytes($globalRaw))
                Write-Atomic $marker ($enc.GetBytes($baseHash))
                continue
            }
            $localRaw=[IO.File]::ReadAllText($file,$enc)
            if ((Identify-Login $localRaw) -cne (Identify-Login $globalRaw)) {throw 'wrongslot'}
            # A previously independent browser login keeps its own refresh lifecycle.
            if (![IO.File]::Exists($marker)) {continue}
            $prior=[IO.File]::ReadAllText($marker,$enc)
            $localHash=Get-Stamp $localRaw
            if ($localHash -ceq $baseHash) {
                if ($prior -cne $baseHash) {Write-Atomic $marker ($enc.GetBytes($baseHash))}
                continue
            }
            if ($localHash -ceq $prior) {
                if ([IO.File]::ReadAllText($file,$enc) -cne $localRaw) {throw 'changed'}
                Write-Atomic $file ($enc.GetBytes($globalRaw))
                Write-Atomic $marker ($enc.GetBytes($baseHash))
            } elseif ($baseHash -ceq $prior) {
                if ($letter -eq $slot) {
                    if ([IO.File]::ReadAllText($active,$enc) -cne $raw) {throw 'changed'}
                    Write-Atomic $active ($enc.GetBytes($localRaw))
                    $raw=$localRaw
                }
                $state.$letter=$localRaw
                Save-Vault
                Write-Atomic $marker ($enc.GetBytes($localHash))
            } else {throw 'conflict'}
        }
        if ($Action -ne 'switch') {Write-Output ($Expected+'|');return}
    }
    # Check both ends of the same handoff under one vault lock.
    if ($Action -eq 'verifyPair') {
        if ($Expected -ceq $Target) {throw 'duplicate'}
        foreach($letter in @($Expected,$Target)) {
            if ($letter -cnotin $slots) {throw 'wrongslot'}
            $dir=Get-PinHome $letter
            Assert-SlotPath $dir
            $candidate=Identify-Login ([IO.File]::ReadAllText((Join-Path $dir 'auth.json'),$enc))
            if ((Identify-Login $state.$letter) -cne $candidate) {throw 'wrongslot'}
        }
        Write-Output ($Expected+'|')
        return
    }
    if ($Action -eq 'verify') {
        $candidate=Identify-Login ([IO.File]::ReadAllText((Join-Path $LoginDir 'auth.json'),$enc))
        if ($Expected -cnotin $slots -or (Identify-Login $state.$Expected) -cne $candidate) {throw 'wrongslot'}
        Write-Output ($Expected+'|')
        return
    }
    if ($Action -eq 'status') {Write-Output ("{0}|{1}" -f $slot,$state.revision);return}
    if ($Expected -cne ($slot+'|'+$state.revision)) {throw 'changed'}
    if ($Action -eq 'remove') {
        # Never reassign a surviving letter or remove the active auth.json.
        if ($Target -cnotmatch '^[A-Z]$' -or $Target -cnotin $slots -or $Target -ceq $slot) {throw 'changed'}
        $dir=Get-PinHome $Target
        Assert-SlotPath $dir
        Assert-NotInUse $dir
        $paths=@((Join-Path $HomePath "codex-switch-usage-$Target.json"))
        if ([IO.Directory]::Exists($dir)) {
            foreach ($name in 'auth.lock','auth.json.lock') {
                $locks+=[IO.File]::Open((Join-Path $dir $name),'OpenOrCreate','ReadWrite','None')
            }
            $file=Join-Path $dir 'auth.json'
            $paths+=@((Join-Path $dir 'codex-switch.sync'),$file)
            if ([IO.File]::Exists($file)) {
                $localRaw=[IO.File]::ReadAllText($file,$enc)
                if ((Identify-Login $localRaw) -cne (Identify-Login $state.$Target)) {throw 'wrongslot'}
            }
        }
        foreach ($p in $paths) {
            if ((Test-Path -LiteralPath $p) -and
                ((Get-Item -Force -LiteralPath $p).Attributes -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint))) {throw 'changed'}
        }
        if ([IO.File]::ReadAllText($active,$enc) -cne $raw) {throw 'changed'}
        Assert-NotInUse $dir
        # Delete only these switcher files. If cleanup fails the vault remains retryable.
        foreach ($p in $paths) {if ([IO.File]::Exists($p)) {[IO.File]::Delete($p)}}
        $state.psobject.Properties.Remove($Target)
        $state.revision=[guid]::NewGuid().ToString('N')
        Save-Vault
        Write-Output ($slot+'|'+$state.revision)
        return
    }
    $state.$slot=$raw
    if ($Action -eq 'add') {
        if ($slots.Count -ge 26) {throw 'changed'}
        $second=[IO.File]::ReadAllText((Join-Path $LoginDir 'auth.json'),$enc)
        $newId=Identify-Login $second
        foreach($key in $slots){if ((Identify-Login $state.$key) -ceq $newId) {throw 'duplicate'}}
        $Target=$null
        foreach ($n in 65..90) {
            $letter=[string][char]$n
            if ($letter -cin $slots) {continue}
            $dir=Get-PinHome $letter
            Assert-SlotPath $dir
            if ([IO.File]::Exists((Join-Path $dir 'auth.json')) -or [IO.File]::Exists((Join-Path $dir 'codex-switch.sync'))) {continue}
            Assert-NotInUse $dir
            $Target=$letter
            break
        }
        if (!$Target) {throw 'changed'}
        $state | Add-Member -NotePropertyName $Target -NotePropertyValue $second
    } elseif ($Action -ne 'switch' -or $slots.Count -lt 2) {throw 'changed'}
    $next=$Target
    $state.revision=[guid]::NewGuid().ToString('N')
    Save-Vault
    if ([IO.File]::ReadAllText($active,$enc) -cne $raw) {throw 'changed'}
    Write-Atomic $active ($enc.GetBytes($state.$next))
    Write-Output ($next+'|'+$state.revision)
} catch {
    $reason=$_.Exception.Message
    if ($reason -notin 'format','unknown','duplicate','changed','wrongslot','signedout','conflict','inuse') {$reason='locked'}
    Write-Output ('error|'+$reason)
    exit 1
} finally {foreach($lock in $locks){$lock.Dispose()}}
