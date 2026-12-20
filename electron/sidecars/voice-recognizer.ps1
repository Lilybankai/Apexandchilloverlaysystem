# voice-recognizer.ps1 — the engineer's push-to-talk ears.
# -----------------------------------------------------------------------------
# One-shot recognition on command. Blocks on stdin; each LISTEN runs a single
# bounded Recognize() — the microphone is captured only inside that call.
# Grammar JSON path arrives via APEX_ENGINEER_GRAMMAR, the scratch dir for
# free-form clips via APEX_ENGINEER_WAVDIR. Runs synchronously throughout:
# event-handler output does not reliably reach redirected stdout from another
# runspace.
#
# Tier 2 rides the SAME listen, not a second recorder: a DictationGrammar
# (named `free`) is loaded beside the closed grammar, and when it wins the
# result's own retained audio is written out for whisper. One utterance, one
# device owner, and the closed grammar keeps returning THE INSTANT it matches.
#
# Rejected utterances keep their audio too. Without desktop dictation (absent
# on many Windows installs) nothing can win an off-list sentence, so
# Recognize() returns null — and "what's my average" used to die as NONE,
# "Say again?", never reaching whisper (field report, 2026-10-01). The engine
# still raises SpeechRecognitionRejected with the utterance's audio. That
# event is QUEUED, not handled — Register-ObjectEvent with no -Action runs no
# script on the engine's thread — and the main loop collects it after
# Recognize() returns, writes the wav and prints REJECTED. NONE now means
# what it says: no usable speech in the window at all.
#
# Which microphone: APEX_ENGINEER_MIC carries a SAPI audio-input token id
# ('' = System default, Windows' default recording device); mic-input.ps1
# owns the choice and the fallback when that device is gone.
#
# A missing or broken microphone never kills the listener (field report
# 2026-10-23: "no microphone" with a headset plugged in). It used to: the
# input was set once at start and an exception there exited the script, and
# an exception inside Recognize() - the device would not open: privacy
# switch, exclusive mode, a headset that reconnected - was uncaught, so the
# process died with its reason on a stderr nobody read and the panel said "no
# microphone was found" until the app restarted. Now the mic is retried on
# every LISTEN and a failure is a MICERR line for THAT press.
#
# Lines out: ENGINE (which recogniser, see Select-Recognizer) and MIC/NOMIC
# (which device, see mic-input.ps1) before READY, NOENGLISH before a no-recogniser
# ERROR, and MIC/NOMIC
# again whenever the input is re-chosen; READY, DICTOK, ERROR<tab>msg (the
# grammar would not load - the only fatal one); and exactly one per LISTEN -
#   HEARD<tab>intent<tab>conf<tab>wav<tab>text
#   FREE<tab>wav<tab>conf<tab>text
#   REJECTED<tab>wav<tab>conf<tab>text      (text is SAPI's low-grade guess)
#   MICERR<tab>message                       (no microphone would open)
#   NONE
#
# Ships as a plain signed script in the app's resources (extraResources) and is
# run with `-File` — never as an encoded command (antivirus-heuristic tell).

$ErrorActionPreference = 'Stop'
# Device names are not all ASCII ("Mikrofon (Realtek(R) Audio)"); the app
# reads UTF-8, and a BOM-less encoder keeps the first line clean.
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Speech
. (Join-Path $PSScriptRoot 'mic-input.ps1')
# Which recogniser: ENGLISH, whatever language Windows is in (field report
# 2026-12, Hungarian Windows: "every time I want to use the engineer I set my
# PC to English and restart"). `New-Object SpeechRecognitionEngine` with no
# argument takes the recogniser for Windows' display language, and every
# GrammarBuilder takes that language too. Windows has no desktop recogniser
# for most languages (Hungarian, Polish, Dutch, ...), so the listener never
# started; and with an English one installed the phrase lists were still
# built as Hungarian, and LoadGrammar refused them. The phrases are English
# and whisper is told the speech is English, so the recogniser has to be
# English too: en-GB, then en-US, then any English. The language pack only
# needs its speech part - the display language and keyboard stay as they are.
#
# No English recogniser at all, but one in another language (a German PC
# without English): the English phrase lists would be heard with German
# sounds and match the wrong command, so only dictation is loaded - every
# question goes to whisper as a FREE clip. No recogniser of any kind: ERROR
# with NOENGLISH first, so the app can tell the driver what to install.
#
# ENGINE<tab>culture<tab>english|other is printed before READY.
function Select-Recognizer {
  $all = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
  foreach ($want in @('en-GB', 'en-US')) {
    foreach ($r in $all) { if ($r.Culture.Name -eq $want) { return $r } }
  }
  foreach ($r in $all) { if ($r.Culture.TwoLetterISOLanguageName -eq 'en') { return $r } }
  if ($all.Count -gt 0) { return $all[0] }
  return $null
}

try {
  $defs = Get-Content -Raw -LiteralPath $env:APEX_ENGINEER_GRAMMAR | ConvertFrom-Json
  $info = Select-Recognizer
  if ($null -eq $info) {
    [Console]::Out.WriteLine('NOENGLISH'); [Console]::Out.Flush()
    throw 'Windows has no speech recogniser installed.'
  }
  $culture = $info.Culture
  $english = $culture.TwoLetterISOLanguageName -eq 'en'
  # Belt and braces: anything that still reads the thread's language (a
  # grammar built without an explicit culture) gets the recogniser's.
  [System.Threading.Thread]::CurrentThread.CurrentCulture = $culture
  [System.Threading.Thread]::CurrentThread.CurrentUICulture = $culture
  $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine($info)
  [Console]::Out.WriteLine("ENGINE`t" + $culture.Name + "`t" + $(if ($english) { 'english' } else { 'other' })); [Console]::Out.Flush()
  if ($english) {
    foreach ($d in $defs) {
      $choices = New-Object System.Speech.Recognition.Choices
      foreach ($p in $d.phrases) { $choices.Add([string]$p) }
      $exact = New-Object System.Speech.Recognition.GrammarBuilder($choices)
      $exact.Culture = $culture
      $g1 = New-Object System.Speech.Recognition.Grammar($exact)
      $g1.Name = [string]$d.intent
      $rec.LoadGrammar($g1)
      $wrapped = New-Object System.Speech.Recognition.GrammarBuilder
      $wrapped.Culture = $culture
      $wrapped.AppendWildcard()
      $wrapped.Append($choices)
      $wrapped.AppendWildcard()
      $g2 = New-Object System.Speech.Recognition.Grammar($wrapped)
      # '~w' marks the wildcard-wrapped twin: a phrase found INSIDE a longer
      # sentence. The app does not trust it on SAPI's word alone (see ask()).
      $g2.Name = [string]$d.intent + '~w'
      $rec.LoadGrammar($g2)
    }
  }
  $dict = $null
  try {
    $dict = New-Object System.Speech.Recognition.DictationGrammar
    $dict.Name = 'free'
    $rec.LoadGrammar($dict)
  } catch { $dict = $null }
  # A non-English recogniser with no dictation either: nothing could win, so
  # fall back to the phrase lists as before rather than not start at all.
  if (-not $english -and $null -eq $dict) {
    foreach ($d in $defs) {
      $choices = New-Object System.Speech.Recognition.Choices
      foreach ($p in $d.phrases) { $choices.Add([string]$p) }
      $gb = New-Object System.Speech.Recognition.GrammarBuilder($choices)
      $gb.Culture = $culture
      $g = New-Object System.Speech.Recognition.Grammar($gb)
      $g.Name = [string]$d.intent
      $rec.LoadGrammar($g)
    }
  }
  # A driver's question has a breath in it ("what's my... average"). With the
  # wildcard grammars every partial match is AMBIGUOUS, so this is the pause
  # that ends the utterance; the 0.5 s default cut sentences mid-thought and
  # whisper only ever heard the first half. Babble timeout stays disabled (0):
  # it would cut exactly the long sentences Tier 2 exists for.
  $rec.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(750)
  $rec.BabbleTimeout = [TimeSpan]::Zero
  $null = Register-ObjectEvent -InputObject $rec -EventName SpeechRecognitionRejected -SourceIdentifier 'apexRejected'
  $null = Register-ObjectEvent -InputObject $rec -EventName SpeechDetected -SourceIdentifier 'apexDetected'
} catch {
  [Console]::Out.WriteLine("ERROR`t" + $_.Exception.Message); [Console]::Out.Flush()
  exit 1
}

# Write one result's retained audio for whisper; '' when there is none.
function Save-Clip($result) {
  try {
    if ($null -eq $result -or $null -eq $result.Audio) { return '' }
    $wav = Join-Path $env:APEX_ENGINEER_WAVDIR ("free-" + [DateTime]::UtcNow.Ticks + ".wav")
    $fsOut = [System.IO.File]::Create($wav)
    try { $result.Audio.WriteToWaveStream($fsOut) } finally { $fsOut.Close() }
    return $wav
  } catch { return '' }
}

# Drop anything an earlier listen left in the queue.
function Clear-Queued {
  Get-Event -SourceIdentifier 'apexRejected' -ErrorAction SilentlyContinue | Remove-Event -ErrorAction SilentlyContinue
  Get-Event -SourceIdentifier 'apexDetected' -ErrorAction SilentlyContinue | Remove-Event -ErrorAction SilentlyContinue
}

# The listen ended with no winner: was it silence, or speech nothing matched?
function Get-RejectedLine {
  try {
    $rej = @(Get-Event -SourceIdentifier 'apexRejected' -ErrorAction SilentlyContinue)
    if ($rej.Count -eq 0) {
      # Speech was detected but its rejection is not queued yet — give the
      # engine's thread a moment rather than call it silence.
      $heard = @(Get-Event -SourceIdentifier 'apexDetected' -ErrorAction SilentlyContinue)
      if ($heard.Count -eq 0) { return 'NONE' }
      $null = Wait-Event -SourceIdentifier 'apexRejected' -Timeout 1
      $rej = @(Get-Event -SourceIdentifier 'apexRejected' -ErrorAction SilentlyContinue)
      if ($rej.Count -eq 0) { return 'NONE' }
    }
    $res = $rej[$rej.Count - 1].SourceEventArgs.Result
    $saved = Save-Clip $res
    if ($saved -eq '') { return 'NONE' }
    $conf = [math]::Round($res.Confidence, 2)
    $text = ([string]$res.Text) -replace "[`t`r`n]", ' '
    return "REJECTED`t$saved`t$conf`t$text"
  } catch {
    return 'NONE'
  } finally {
    Clear-Queued
  }
}

# Choose the input now and on any LISTEN after a failure. $micOk false means
# the next press tries again: a headset switched on after the app started
# works on its first press, not after a restart.
$micId = [string]$env:APEX_ENGINEER_MIC
$micOk = $false
$micWhy = ''
function Connect-Mic {
  $r = Set-MicInput $rec $micId
  $script:micOk = [bool]$r.ok
  $script:micWhy = [string]$r.why
  [Console]::Out.WriteLine((Format-MicLine $r)); [Console]::Out.Flush()
}
Connect-Mic

[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
if ($null -ne $dict) { [Console]::Out.WriteLine('DICTOK'); [Console]::Out.Flush() }
while ($true) {
  $cmd = [Console]::In.ReadLine()
  if ($null -eq $cmd) { break }
  if ($cmd -notmatch '^LISTEN') { continue }
  $secs = 6
  if ($cmd -match 'LISTEN (\d+)') { $secs = [int]$Matches[1] }
  if (-not $micOk) { Connect-Mic }
  if (-not $micOk) {
    [Console]::Out.WriteLine("MICERR`t" + (Format-MicText $micWhy)); [Console]::Out.Flush()
    continue
  }
  try {
    Clear-Queued
    $r = $rec.Recognize([TimeSpan]::FromSeconds($secs))
  } catch {
    # The device would not open (or vanished mid-listen). Say so for this
    # press and choose again on the next one.
    $e = $_.Exception
    while ($null -ne $e.InnerException) { $e = $e.InnerException }
    $micOk = $false
    $micWhy = Format-MicText $e.Message
    Clear-Queued
    [Console]::Out.WriteLine("MICERR`t" + $micWhy); [Console]::Out.Flush()
    continue
  }
  if ($null -eq $r) {
    [Console]::Out.WriteLine((Get-RejectedLine)); [Console]::Out.Flush()
    continue
  }
  Clear-Queued
  $conf = [math]::Round($r.Confidence, 2)
  # Retain the utterance audio for EVERY result, not only dictation ones. A
  # low-confidence grammar match used to arrive with no audio at all, so the
  # app could neither verify it with whisper nor fall through to the cloud —
  # the driver's "tyres" simply died. The wav rides the HEARD line so the app
  # can second-guess SAPI with the better recognizer.
  $saved = Save-Clip $r
  if ($r.Grammar.Name -ne 'free') {
    [Console]::Out.WriteLine("HEARD`t$($r.Grammar.Name)`t$conf`t$saved`t$($r.Text)")
  } else {
    [Console]::Out.WriteLine("FREE`t$saved`t$conf`t$($r.Text)")
  }
  [Console]::Out.Flush()
}
