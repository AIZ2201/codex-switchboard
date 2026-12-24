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
        if (!$state.B) {throw 'changed'}
        if ($Action -eq 'switch') {
            if ($Expected -cne ($slot+'|'+$state.revision)) {throw 'changed'}
            if (!$Target) {$Target=if ($slot -eq 'A') {'B'} else {'A'}}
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
    if ($Action -eq 'verify') {
        $candidate=Identify-Login ([IO.File]::ReadAllText((Join-Path $LoginDir 'auth.json'),$enc))
        if ($Expected -cnotin $slots -or (Identify-Login $state.$Expected) -cne $candidate) {throw 'wrongslot'}
        Write-Output ($Expected+'|')
        return
    }
    if ($Action -eq 'status') {Write-Output ("{0}|{1}" -f $slot,$state.revision);return}
    if ($Expected -cne ($slot+'|'+$state.revision)) {throw 'changed'}
    $state.$slot=$raw
    if ($Action -eq 'add') {
        if ($slots.Count -ge 26) {throw 'changed'}
        $second=[IO.File]::ReadAllText((Join-Path $LoginDir 'auth.json'),$enc)
        $newId=Identify-Login $second
        foreach($key in $slots){if ((Identify-Login $state.$key) -ceq $newId) {throw 'duplicate'}}
        $Target=[string][char](65+$slots.Count)
        if ($Target -cin $slots) {throw 'changed'}
        $state | Add-Member -NotePropertyName $Target -NotePropertyValue $second
    } elseif ($Action -ne 'switch' -or !$state.B) {throw 'changed'}
    $next=$Target
    $state.revision=[guid]::NewGuid().ToString('N')
    Save-Vault
    if ([IO.File]::ReadAllText($active,$enc) -cne $raw) {throw 'changed'}
    Write-Atomic $active ($enc.GetBytes($state.$next))
    Write-Output ($next+'|'+$state.revision)
} catch {
    $reason=$_.Exception.Message
    if ($reason -notin 'format','unknown','duplicate','changed','wrongslot','signedout','conflict') {$reason='locked'}
    Write-Output ('error|'+$reason)
    exit 1
} finally {foreach($lock in $locks){$lock.Dispose()}}
