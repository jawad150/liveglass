# LiveGlass - live Instagram studio
# Cinematic desktop popups: a tiny WPF host started by the dashboard server.
# It reads one base64-encoded JSON popup per line on stdin and shows an animated card
# (slide-in, glow bloom, light flare sweep, top light streak, countdown hairline)
# in the bottom-right corner, over any app, without taking focus. Exits when stdin closes.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Xaml
$ErrorActionPreference = 'Continue'
# Presence for quiet hours / game mode: idle time + Windows' notification state
# (SHQueryUserNotificationState: 1 locked, 2 full-screen app, 3 full-screen game, 4 presentation, 7 full-screen store app)
$global:JDPresence = $false
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class JDWin {
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  public static long IdleMs() {
    LASTINPUTINFO l = new LASTINPUTINFO();
    l.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref l)) return -1;
    return (long)unchecked((uint)Environment.TickCount - l.dwTime);
  }
  public static int NotifyState() { int s; return SHQueryUserNotificationState(out s) == 0 ? s : 0; }
}
'@
  $global:JDPresence = $true
} catch {
  [Console]::Error.WriteLine('popup: presence unavailable: ' + $_.Exception.Message)
}

$global:LG = @{ open = (New-Object System.Collections.ArrayList); state = @{}; player = $null; max = 4 }
$global:LG.xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ShowActivated="False" Focusable="False"
        ResizeMode="NoResize" Width="392" SizeToContent="Height" Cursor="Hand">
  <Grid x:Name="Root" Margin="18">
    <Grid.RenderTransform><TranslateTransform X="0"/></Grid.RenderTransform>
    <Border x:Name="GlowBox" CornerRadius="18" Background="#FF0E0E10">
      <Border.Effect><DropShadowEffect Color="#CDB48A" BlurRadius="10" ShadowDepth="0" Opacity="0"/></Border.Effect>
    </Border>
    <Border x:Name="Card" CornerRadius="18" BorderThickness="1" ClipToBounds="True">
      <Border.Background>
        <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
          <GradientStop Color="#FA1B1B20" Offset="0"/>
          <GradientStop Color="#FA0D0D0F" Offset="1"/>
        </LinearGradientBrush>
      </Border.Background>
      <Border.BorderBrush>
        <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
          <GradientStop Color="#66F2E9D8" Offset="0"/>
          <GradientStop Color="#14FFFFFF" Offset="0.45"/>
          <GradientStop Color="#40CDB48A" Offset="1"/>
        </LinearGradientBrush>
      </Border.BorderBrush>
      <Grid>
        <Rectangle x:Name="Flare" Width="150" HorizontalAlignment="Left" IsHitTestVisible="False">
          <Rectangle.Fill>
            <LinearGradientBrush StartPoint="0,0.5" EndPoint="1,0.5">
              <GradientStop Color="#00FFF6E4" Offset="0"/>
              <GradientStop Color="#40FFF6E4" Offset="0.5"/>
              <GradientStop Color="#00FFF6E4" Offset="1"/>
            </LinearGradientBrush>
          </Rectangle.Fill>
          <Rectangle.RenderTransform>
            <TransformGroup><SkewTransform AngleX="-22"/><TranslateTransform X="-220"/></TransformGroup>
          </Rectangle.RenderTransform>
        </Rectangle>
        <Rectangle x:Name="Streak" Height="1" VerticalAlignment="Top" Margin="46,0" Opacity="0" IsHitTestVisible="False">
          <Rectangle.Fill>
            <LinearGradientBrush StartPoint="0,0.5" EndPoint="1,0.5">
              <GradientStop Color="#00F2E9D8" Offset="0"/>
              <GradientStop Color="#EEFFF8EC" Offset="0.5"/>
              <GradientStop Color="#00F2E9D8" Offset="1"/>
            </LinearGradientBrush>
          </Rectangle.Fill>
        </Rectangle>
        <Grid Margin="14,14,14,17">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <Border x:Name="IconBox" Width="36" Height="36" CornerRadius="11" Background="#1FCDB48A" VerticalAlignment="Center">
            <TextBlock x:Name="Icon" FontFamily="Segoe Fluent Icons, Segoe MDL2 Assets" FontSize="15" Foreground="#E3CDA2"
                       HorizontalAlignment="Center" VerticalAlignment="Center"/>
          </Border>
          <StackPanel Grid.Column="1" Margin="12,0,10,0" VerticalAlignment="Center">
            <TextBlock x:Name="Kicker" FontFamily="Georgia" FontSize="11" FontWeight="SemiBold" Foreground="#B89D6E"/>
            <TextBlock x:Name="Body" FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="13" Foreground="#F0ECE5"
                       TextWrapping="Wrap" TextTrimming="CharacterEllipsis" MaxHeight="38" Margin="0,3,0,0"/>
            <TextBlock x:Name="Meta" FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="11" Foreground="#85817A" Margin="0,4,0,0"/>
          </StackPanel>
          <Border x:Name="ThumbBox" Grid.Column="2" Width="44" Height="56" CornerRadius="9" VerticalAlignment="Center">
            <Border.Background><ImageBrush x:Name="ThumbBrush" Stretch="UniformToFill"/></Border.Background>
          </Border>
        </Grid>
        <Rectangle x:Name="Progress" Height="2" VerticalAlignment="Bottom" Fill="#CDB48A" Opacity="0.55" IsHitTestVisible="False" RenderTransformOrigin="0,0.5">
          <Rectangle.RenderTransform><ScaleTransform ScaleX="1"/></Rectangle.RenderTransform>
        </Rectangle>
      </Grid>
    </Border>
  </Grid>
</Window>
'@

$global:LG.icon = @{
  launch = 0xEC4A; record = 0xE735; recap = 0xE8B2
  like = 0xEB52; comment = 0xE90A; share = 0xE72D; save = 0xE718; repost = 0xE8EE; follow = 0xE8FA
  unfollow = 0xE8F8; viral = 0xE945; milestone = 0xE7C1; views = 0xE890; post = 0xE8B9; summary = 0xEA8F
}

function global:New-Ease { $e = New-Object System.Windows.Media.Animation.CubicEase; $e.EasingMode = 'EaseOut'; $e }
function global:New-Anim($from, $to, $ms, $delay = 0) {
  $a = New-Object System.Windows.Media.Animation.DoubleAnimation
  if ($null -ne $from) { $a.From = $from }
  $a.To = $to
  $a.Duration = [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds($ms))
  $a.BeginTime = [TimeSpan]::FromMilliseconds($delay)
  $a.EasingFunction = New-Ease
  $a
}
function global:New-Keys($pairs) {
  $k = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames
  foreach ($p in $pairs) {
    $f = New-Object System.Windows.Media.Animation.SplineDoubleKeyFrame
    $f.Value = $p[1]
    $f.KeyTime = [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromMilliseconds($p[0]))
    $f.KeySpline = New-Object System.Windows.Media.Animation.KeySpline(0.25, 0.1, 0.25, 1)
    [void]$k.KeyFrames.Add($f)
  }
  $k
}

# Stack cards upwards from the bottom-right corner of the work area (above the taskbar).
function global:Update-Layout {
  $wa = [System.Windows.SystemParameters]::WorkArea
  $bottom = $wa.Bottom + 6
  for ($i = $global:LG.open.Count - 1; $i -ge 0; $i--) {
    $w = $global:LG.open[$i]
    $h = $w.ActualHeight
    if (-not $h -or $h -le 0) { $h = 128 }
    $top = $bottom - $h
    $w.Left = $wa.Right - $w.Width + 4
    $st = $global:LG.state[$w.GetHashCode()]
    if ($st -and $st.placed) {
      $w.BeginAnimation([System.Windows.Window]::TopProperty, (New-Anim $null $top 340))
    } else {
      $w.Top = $top
      if ($st) { $st.placed = $true }
    }
    $bottom = $top + 26 # cards keep a 10px gap; the window carries an 18px transparent glow margin
  }
}

function global:Close-Popup($w) {
  $st = $global:LG.state[$w.GetHashCode()]
  if (-not $st -or $st.closing) { return }
  $st.closing = $true
  $st.timer.Stop()
  $fade = New-Anim $null 0 320
  $fade.Add_Completed({
    [void]$global:LG.open.Remove($w)
    $global:LG.state.Remove($w.GetHashCode())
    $w.Close()
    Update-Layout
  }.GetNewClosure())
  $w.Content.RenderTransform.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, (New-Anim $null 46 320))
  $w.BeginAnimation([System.Windows.Window]::OpacityProperty, $fade)
}

function global:Show-Popup($d) {
  $w = [Windows.Markup.XamlReader]::Parse($global:LG.xaml)
  $root = $w.FindName('Root')
  $w.FindName('Kicker').Text = ([string]$d.kicker).ToUpperInvariant()
  $w.FindName('Body').Text = [string]$d.body
  $w.FindName('Meta').Text = [string]$d.meta
  $code = $global:LG.icon[[string]$d.kind]
  if (-not $code) { $code = $global:LG.icon['summary'] }
  $w.FindName('Icon').Text = [string][char]$code
  if ($d.image -and (Test-Path -LiteralPath $d.image)) {
    $bmp = New-Object System.Windows.Media.Imaging.BitmapImage
    $bmp.BeginInit()
    $bmp.UriSource = New-Object System.Uri($d.image)
    $bmp.CacheOption = 'OnLoad'
    $bmp.DecodePixelWidth = 132
    $bmp.EndInit()
    $w.FindName('ThumbBrush').ImageSource = $bmp
  } else {
    $w.FindName('ThumbBox').Visibility = 'Collapsed'
  }
  $glow = $w.FindName('GlowBox').Effect
  if ($d.strong) { $glow.Color = [System.Windows.Media.Color]::FromRgb(0xF2, 0xD9, 0xA6) }
  $progress = $w.FindName('Progress')
  $duration = 6500
  if ($d.duration) { $duration = [int]$d.duration }

  $timer = New-Object System.Windows.Threading.DispatcherTimer
  $timer.Interval = [TimeSpan]::FromMilliseconds($duration)
  $global:LG.state[$w.GetHashCode()] = @{ placed = $false; closing = $false; timer = $timer }
  $timer.Add_Tick({ Close-Popup $w }.GetNewClosure())

  $url = [string]$d.url
  $w.Add_MouseLeftButtonUp({ if ($url) { Start-Process $url }; Close-Popup $w }.GetNewClosure())
  $w.Add_MouseEnter({
    $timer.Stop()
    $sx = $progress.RenderTransform.ScaleX
    $progress.RenderTransform.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $null)
    $progress.RenderTransform.ScaleX = $sx
  }.GetNewClosure())
  $w.Add_MouseLeave({
    $timer.Interval = [TimeSpan]::FromMilliseconds(2600)
    $timer.Start()
    $a = New-Object System.Windows.Media.Animation.DoubleAnimation(0, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(2600)))
    $progress.RenderTransform.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $a)
  }.GetNewClosure())

  while ($global:LG.open.Count -ge $global:LG.max) { Close-Popup $global:LG.open[0]; [void]$global:LG.open.RemoveAt(0) }
  [void]$global:LG.open.Add($w)
  $w.Opacity = 0
  $w.Show()
  $w.UpdateLayout()
  Update-Layout

  # entrance: slide + fade, glow bloom that settles, flare sweep, light streak, countdown hairline
  $root.RenderTransform.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, (New-Anim 80 0 560))
  $w.BeginAnimation([System.Windows.Window]::OpacityProperty, (New-Anim 0 1 340))
  $peak = 0.7; if ($d.strong) { $peak = 0.95 }
  $glow.BeginAnimation([System.Windows.Media.Effects.DropShadowEffect]::OpacityProperty, (New-Keys @(@(0, 0), @(380, $peak), @(1500, 0.24))))
  $glow.BeginAnimation([System.Windows.Media.Effects.DropShadowEffect]::BlurRadiusProperty, (New-Keys @(@(0, 6), @(380, 40), @(1500, 22))))
  $flareX = $w.FindName('Flare').RenderTransform.Children[1]
  $flareX.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, (New-Anim -220 480 1050 240))
  if ($d.strong) { $w.FindName('Flare').RenderTransform.Children[1].BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, (New-Keys @(@(0, -220), @(240, -220), @(1100, 480), @(1500, -220), @(2300, 480)))) }
  $w.FindName('Streak').BeginAnimation([System.Windows.UIElement]::OpacityProperty, (New-Keys @(@(0, 0), @(450, 1), @(1800, 0.45))))
  $icon = $w.FindName('IconBox')
  $icon.RenderTransformOrigin = New-Object System.Windows.Point(0.5, 0.5)
  $icon.RenderTransform = New-Object System.Windows.Media.ScaleTransform(1, 1)
  $pop = New-Keys @(@(0, 0.6), @(260, 0.6), @(520, 1.12), @(760, 1))
  $icon.RenderTransform.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $pop)
  $icon.RenderTransform.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $pop)
  $bar = New-Object System.Windows.Media.Animation.DoubleAnimation(1, 0, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds($duration)))
  $progress.RenderTransform.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $bar)
  $timer.Start()

  if ($d.sound -and $d.chime -and (Test-Path -LiteralPath $d.chime)) {
    try { $global:LG.player = New-Object System.Media.SoundPlayer([string]$d.chime); $global:LG.player.Play() } catch { }
  }
}

# stdin → popups (ReadLineAsync polled on the UI thread keeps everything single-threaded)
$global:LG.reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::ASCII)
$global:LG.task = $global:LG.reader.ReadLineAsync()
$global:LG.pump = New-Object System.Windows.Threading.DispatcherTimer
$global:LG.pump.Interval = [TimeSpan]::FromMilliseconds(120)
$global:LG.pump.Add_Tick({
  while ($global:LG.task.IsCompleted) {
    $line = $global:LG.task.Result
    if ($null -eq $line) {
      $global:LG.pump.Stop()
      [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
      return
    }
    try {
      $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Trim()))
      if ($json) { Show-Popup ($json | ConvertFrom-Json) }
    } catch {
      [Console]::Error.WriteLine("popup: " + $_.Exception.Message)
    }
    $global:LG.task = $global:LG.reader.ReadLineAsync()
  }
})
$global:LG.pump.Start()
if ($global:JDPresence) {
  function global:Send-Presence { [Console]::Out.WriteLine("presence $([JDWin]::IdleMs()) $([JDWin]::NotifyState())"); [Console]::Out.Flush() }
  Send-Presence
  $global:LG.presence = New-Object System.Windows.Threading.DispatcherTimer
  $global:LG.presence.Interval = [TimeSpan]::FromSeconds(10)
  $global:LG.presence.Add_Tick({ Send-Presence })
  $global:LG.presence.Start()
}
# an error inside one animation or click handler must never stop the popup loop
[System.Windows.Threading.Dispatcher]::CurrentDispatcher.add_UnhandledException({
  param($sender, $e)
  [Console]::Error.WriteLine('popup: ' + $e.Exception.Message)
  $e.Handled = $true
})
[System.Windows.Threading.Dispatcher]::Run()
