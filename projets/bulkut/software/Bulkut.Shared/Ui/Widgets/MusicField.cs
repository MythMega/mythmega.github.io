using System.Globalization;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Layout;
using Avalonia.Media;
using Bulkut.Core.Features;
using Bulkut.Core.Models;

namespace Bulkut.Ui.Widgets;

/// <summary>
/// Background music panel shared by Collage and Intro/Outro: a playlist, loop
/// and shuffle switches, a volume slider (10% by default) and a music fade.
/// Intro/Outro adds the "apply on intro / outro" switches.
/// </summary>
public sealed class MusicField : StackPanel
{
    private readonly AppServices _services;
    private readonly LocScope _loc;
    private readonly MusicSettings _music;
    private readonly FadeConfig _config;
    private readonly Action? _onChange;
    private readonly StackPanel _tracks = new() { Spacing = 6 };
    private readonly TextBlock _empty;
    private readonly CheckBox _loop;
    private readonly CheckBox _shuffle;
    private readonly CheckBox _applyIntro;
    private readonly CheckBox _applyOutro;
    private readonly Slider _volume;
    private readonly TextBox _volumeBox;
    private readonly ComboBox _fadeMode = new() { MinWidth = 168 };
    private readonly Slider _fadeSlider;
    private readonly TextBox _fadeBox;
    private readonly Dictionary<string, double> _durations = new(StringComparer.OrdinalIgnoreCase);
    private bool _syncing;

    public MusicField(
        LocScope loc,
        MusicSettings music,
        FadeConfig config,
        AppServices services,
        Action? onChange = null,
        bool showEdges = false)
    {
        _loc = loc;
        _music = music;
        _config = config;
        _services = services;
        _onChange = onChange;
        Spacing = 7;

        Children.Add(loc.Text("music.title", "label"));
        Children.Add(loc.Text("music.hint", "muted"));

        var add = new Button { Classes = { "compact" }, HorizontalAlignment = HorizontalAlignment.Left };
        var addContent = Ui.HStack(6);
        addContent.Children.Add(Ui.Icon("M12 5v14 M5 12h14", 14, Ui.NavyBrush, 2.2));
        addContent.Children.Add(loc.Text("music.add", "label"));
        add.Content = addContent;
        add.Click += async (_, _) => await AddMusicAsync();
        Children.Add(add);

        _empty = loc.Text("music.empty", "muted");
        Children.Add(_tracks);
        Children.Add(_empty);

        _loop = MakeCheck("music.loop", () => _music.Loop, value => _music.Loop = value);
        _shuffle = MakeCheck("music.shuffle", () => _music.Shuffle, value => _music.Shuffle = value);
        Children.Add(_loop);
        Children.Add(_shuffle);

        _applyIntro = MakeCheck("music.applyIntro", () => _music.ApplyIntro, value => _music.ApplyIntro = value);
        _applyOutro = MakeCheck("music.applyOutro", () => _music.ApplyOutro, value => _music.ApplyOutro = value);
        if (showEdges)
        {
            Children.Add(_applyIntro);
            Children.Add(_applyOutro);
        }

        // Volume (percent, 10% by default).
        Children.Add(loc.Text("music.volume", "label"));
        Children.Add(loc.Text("music.volumeHint", "muted"));
        _volume = new Slider
        {
            Minimum = 0,
            Maximum = 100,
            TickFrequency = 1,
            Value = Concat.NormalizeVolume(_music.Volume),
            Width = 190,
        };
        _volumeBox = new TextBox
        {
            Width = 66,
            Text = Math.Round(Concat.NormalizeVolume(_music.Volume)).ToString(CultureInfo.InvariantCulture),
            HorizontalContentAlignment = HorizontalAlignment.Right,
        };
        var volumeRow = Ui.HStack(8);
        volumeRow.Children.Add(_volume);
        volumeRow.Children.Add(_volumeBox);
        volumeRow.Children.Add(Ui.Text("%", "muted", 11.5));
        Children.Add(volumeRow);

        _volume.ValueChanged += (_, _) =>
        {
            if (_syncing) return;
            _music.Volume = Concat.NormalizeVolume(Math.Round(_volume.Value));
            _volumeBox.Text = Math.Round(_music.Volume).ToString(CultureInfo.InvariantCulture);
            _onChange?.Invoke();
        };
        _volumeBox.LostFocus += (_, _) => CommitVolume();
        _volumeBox.KeyDown += (_, args) =>
        {
            if (args.Key is not (Key.Enter or Key.Return)) return;
            CommitVolume();
            args.Handled = true;
        };

        // Music fade mode and duration.
        Children.Add(loc.Text("music.fade", "label"));
        BuildFadeItems();
        _fadeMode.SelectionChanged += (_, _) =>
        {
            if (_syncing) return;
            _music.Fade.Audio = Fades.NormalizeMode(SelectedMode());
            _onChange?.Invoke();
        };
        Children.Add(_fadeMode);

        var min = config.Min > 0 ? config.Min : 0.1;
        var max = config.Max >= min ? config.Max : 1;
        var step = config.Step > 0 ? config.Step : 0.1;
        var fadeDuration = Fades.NormalizeDuration(_music.Fade.Duration, config);
        Children.Add(loc.Text("music.fadeDuration", "label"));
        Children.Add(loc.Text("music.fadeDurationHint", "muted"));
        _fadeSlider = new Slider
        {
            Minimum = min,
            Maximum = max,
            TickFrequency = step,
            Value = fadeDuration,
            Width = 190,
        };
        _fadeBox = new TextBox
        {
            Width = 66,
            Text = fadeDuration.ToString("0.0", CultureInfo.InvariantCulture),
            HorizontalContentAlignment = HorizontalAlignment.Right,
        };
        var fadeDurationRow = Ui.HStack(8);
        fadeDurationRow.Children.Add(_fadeSlider);
        fadeDurationRow.Children.Add(_fadeBox);
        fadeDurationRow.Children.Add(Ui.Text("s", "muted", 11.5));
        Children.Add(fadeDurationRow);

        _fadeSlider.ValueChanged += (_, _) =>
        {
            if (_syncing) return;
            _music.Fade.Duration = Fades.NormalizeDuration(_fadeSlider.Value, _config);
            _fadeBox.Text = _music.Fade.Duration.ToString("0.0", CultureInfo.InvariantCulture);
            _onChange?.Invoke();
        };
        _fadeBox.LostFocus += (_, _) => CommitFadeDuration();
        _fadeBox.KeyDown += (_, args) =>
        {
            if (args.Key is not (Key.Enter or Key.Return)) return;
            CommitFadeDuration();
            args.Handled = true;
        };

        RebuildTracks();
        _ = LoadDurationsAsync();
    }

    /// <summary>Repaints the controls after the bound settings or the language changed.</summary>
    public void Refresh()
    {
        _syncing = true;
        try
        {
            _loop.IsChecked = _music.Loop;
            _shuffle.IsChecked = _music.Shuffle;
            _applyIntro.IsChecked = _music.ApplyIntro;
            _applyOutro.IsChecked = _music.ApplyOutro;
            var volume = Concat.NormalizeVolume(_music.Volume);
            _volume.Value = Math.Round(volume);
            _volumeBox.Text = Math.Round(volume).ToString(CultureInfo.InvariantCulture);
            BuildFadeItems();
            var duration = Fades.NormalizeDuration(_music.Fade.Duration, _config);
            _fadeSlider.Value = duration;
            _fadeBox.Text = duration.ToString("0.0", CultureInfo.InvariantCulture);
        }
        finally
        {
            _syncing = false;
        }
        RebuildTracks();
        _ = LoadDurationsAsync();
    }

    private CheckBox MakeCheck(string key, Func<bool> read, Action<bool> write)
    {
        var check = new CheckBox { Content = _loc.Text(key, "label"), IsChecked = read() };
        check.IsCheckedChanged += (_, _) =>
        {
            if (_syncing) return;
            write(check.IsChecked == true);
            _onChange?.Invoke();
        };
        return check;
    }

    private void BuildFadeItems()
    {
        _syncing = true;
        try
        {
            _fadeMode.Items.Clear();
            foreach (var mode in Fades.Modes)
            {
                _fadeMode.Items.Add(new ComboBoxItem
                {
                    Tag = mode,
                    Content = _loc.Text($"fade.modes.{mode}", "body"),
                });
            }
            _fadeMode.SelectedIndex = Math.Max(0, Array.IndexOf(Fades.Modes, Fades.NormalizeMode(_music.Fade.Audio)));
        }
        finally
        {
            _syncing = false;
        }
    }

    private string SelectedMode() =>
        _fadeMode.SelectedItem is ComboBoxItem { Tag: string mode } ? mode : "none";

    private async Task AddMusicAsync()
    {
        var paths = await FilePicker.PickAudioAsync(this, multiple: true);
        if (paths.Count == 0) return;

        var changed = false;
        foreach (var path in paths)
        {
            if (_music.Tracks.Contains(path, StringComparer.OrdinalIgnoreCase)) continue;
            try
            {
                var info = await _services.Engine.ProbeAsync(path, CancellationToken.None);
                if (!info.HasAudio || info.Duration <= 0)
                {
                    _services.Toasts.Error(_loc.T("errors.noAudioFile", ("name", Path.GetFileName(path))));
                    continue;
                }
                _durations[path] = info.Duration;
            }
            catch (Exception exception)
            {
                _services.Toasts.Error(Ui.DescribeError(exception, _services.I18n));
                continue;
            }
            _music.Tracks.Add(path);
            changed = true;
        }

        if (!changed) return;
        RebuildTracks();
        _onChange?.Invoke();
    }

    private void RemoveTrack(string path)
    {
        if (!_music.Tracks.Remove(path)) return;
        RebuildTracks();
        _onChange?.Invoke();
    }

    private void RebuildTracks()
    {
        _tracks.Children.Clear();
        foreach (var path in _music.Tracks.ToList())
        {
            var name = Ui.Text(Path.GetFileName(path), "label");
            name.TextTrimming = TextTrimming.CharacterEllipsis;
            ToolTip.SetTip(name, path);
            var duration = Ui.Text(
                _durations.TryGetValue(path, out var seconds) ? Timecode.FormatDuration(seconds) : "",
                "muted",
                11);
            var info = Ui.VStack(1);
            info.Children.Add(name);
            info.Children.Add(duration);

            var remove = Ui.IconButton(
                "M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14 M10 11v6 M14 11v6",
                _loc.T("common.remove"),
                () => RemoveTrack(path),
                danger: true);
            remove.VerticalAlignment = VerticalAlignment.Center;

            var row = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto") };
            row.Children.Add(info);
            Grid.SetColumn(remove, 1);
            row.Children.Add(remove);
            _tracks.Children.Add(new Border { Classes = { "inset" }, Padding = new Thickness(8), Child = row });
        }
        _empty.IsVisible = _music.Tracks.Count == 0;
    }

    private async Task LoadDurationsAsync()
    {
        var missing = _music.Tracks.Where(path => !_durations.ContainsKey(path)).ToList();
        if (missing.Count == 0) return;

        var changed = false;
        foreach (var path in missing)
        {
            try
            {
                var info = await _services.Engine.ProbeAsync(path, CancellationToken.None);
                if (info.Duration <= 0) continue;
                _durations[path] = info.Duration;
                changed = true;
            }
            catch (Exception)
            {
                // A missing or unreadable file simply shows no duration.
            }
        }
        if (changed) RebuildTracks();
    }

    private void CommitVolume()
    {
        var min = 0;
        var max = 100;
        if (!double.TryParse(_volumeBox.Text, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) ||
            !double.IsFinite(parsed) ||
            parsed < min ||
            parsed > max)
        {
            _services.Toasts.Error(_loc.T("errors.numberRange", ("min", min), ("max", max)));
            _volumeBox.Text = Math.Round(Concat.NormalizeVolume(_music.Volume)).ToString(CultureInfo.InvariantCulture);
            return;
        }

        _music.Volume = Concat.NormalizeVolume(Math.Round(parsed));
        _syncing = true;
        try
        {
            _volume.Value = _music.Volume;
        }
        finally
        {
            _syncing = false;
        }
        _volumeBox.Text = Math.Round(_music.Volume).ToString(CultureInfo.InvariantCulture);
        _onChange?.Invoke();
    }

    private void CommitFadeDuration()
    {
        var min = _config.Min > 0 ? _config.Min : 0.1;
        var max = _config.Max >= min ? _config.Max : 1;
        if (!double.TryParse(_fadeBox.Text, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) ||
            !double.IsFinite(parsed) ||
            parsed < min ||
            parsed > max)
        {
            _services.Toasts.Error(_loc.T("errors.numberRange", ("min", min), ("max", max)));
            _fadeBox.Text = _music.Fade.Duration.ToString("0.0", CultureInfo.InvariantCulture);
            return;
        }

        _music.Fade.Duration = Fades.NormalizeDuration(parsed, _config);
        _syncing = true;
        try
        {
            _fadeSlider.Value = _music.Fade.Duration;
        }
        finally
        {
            _syncing = false;
        }
        _fadeBox.Text = _music.Fade.Duration.ToString("0.0", CultureInfo.InvariantCulture);
        _onChange?.Invoke();
    }
}
