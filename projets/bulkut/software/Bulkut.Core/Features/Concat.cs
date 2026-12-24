using System.Globalization;
using Bulkut.Core.Models;

namespace Bulkut.Core.Features;

public sealed record ConcatClip(bool HasAudio, double Duration, int Width, int Height, bool IncludeAudio = true);

public sealed record ConcatMusicTrack(string Path, double Duration);

public sealed record MusicOccurrence(int TrackIndex, double Duration);

/// <summary>Music occurrences already planned for a given output duration.</summary>
public sealed record MusicPlan(
    IReadOnlyList<ConcatMusicTrack> Tracks,
    IReadOnlyList<MusicOccurrence> Occurrences,
    double Volume,
    FadeSettings Fade,
    IReadOnlyList<bool>? Apply = null);

/// <summary>Background music request: tracks plus loop, shuffle, volume and fade options.</summary>
public sealed record ConcatMusic(
    IReadOnlyList<ConcatMusicTrack> Tracks,
    bool Loop = true,
    bool Shuffle = false,
    double Volume = 10,
    FadeSettings? Fade = null,
    IReadOnlyList<bool>? Apply = null);

public sealed record ConcatPlan(IReadOnlyList<string> Args, double Duration);

/// <summary>
/// Joining videos that can differ in resolution, frame rate and audio layout.
/// Every input is normalised (letterboxed scale, constant frame rate, stereo
/// 48 kHz) before the concat filter. Optional background music is mixed into
/// the same audio track, in addition to the original sound.
/// </summary>
public static class Concat
{
    private const int FallbackWidth = 1280;
    private const int FallbackHeight = 720;
    private const int MaxOccurrences = 2000;

    public static (int Width, int Height) TargetSize(IEnumerable<ConcatClip> clips)
    {
        ConcatClip? best = null;
        foreach (var clip in clips)
        {
            if (clip.Width < 16 || clip.Height < 16) continue;
            if (best is null || clip.Width * clip.Height > best.Width * best.Height) best = clip;
        }

        var width = best?.Width ?? FallbackWidth;
        var height = best?.Height ?? FallbackHeight;
        return (Even(width), Even(height));
    }

    public static double TotalDuration(IEnumerable<ConcatClip> clips) =>
        Timecode.RoundTo(clips.Sum(clip => Math.Max(0, clip.Duration)));

    /// <summary>Volume in percent, clamped to 0-100. 10 when the value is invalid.</summary>
    public static double NormalizeVolume(double volume) =>
        double.IsFinite(volume) ? Math.Clamp(volume, 0, 100) : 10;

    /// <summary>
    /// Expands the playlist to cover the output duration: each track plays in
    /// order (shuffled once when requested), and repeats while <paramref name="loop"/>
    /// is on. The last occurrence is trimmed to the remaining time.
    /// </summary>
    public static IReadOnlyList<MusicOccurrence> PlanOccurrences(
        IReadOnlyList<ConcatMusicTrack> tracks,
        double totalDuration,
        bool loop,
        bool shuffle,
        Random? random = null)
    {
        var order = new List<int>();
        for (var index = 0; index < tracks.Count; index++)
        {
            if (tracks[index].Duration > 0 && !string.IsNullOrWhiteSpace(tracks[index].Path)) order.Add(index);
        }
        if (order.Count == 0 || !(totalDuration > 0)) return [];

        if (shuffle)
        {
            random ??= Random.Shared;
            for (var index = order.Count - 1; index > 0; index--)
            {
                var swap = random.Next(index + 1);
                (order[index], order[swap]) = (order[swap], order[index]);
            }
        }

        var occurrences = new List<MusicOccurrence>();
        var remaining = totalDuration;
        do
        {
            foreach (var trackIndex in order)
            {
                if (remaining <= 1e-6 || occurrences.Count >= MaxOccurrences) break;
                var length = Math.Min(tracks[trackIndex].Duration, remaining);
                occurrences.Add(new MusicOccurrence(trackIndex, length));
                remaining -= length;
            }
        } while (loop && remaining > 1e-6 && occurrences.Count < MaxOccurrences);

        return occurrences;
    }

    public static MusicPlan? BuildMusicPlan(ConcatMusic? music, double totalDuration, Random? random = null)
    {
        if (music is null) return null;
        var tracks = music.Tracks
            .Where(track => track.Duration > 0 && !string.IsNullOrWhiteSpace(track.Path))
            .ToList();
        if (tracks.Count == 0) return null;

        var occurrences = PlanOccurrences(tracks, totalDuration, music.Loop, music.Shuffle, random);
        if (occurrences.Count == 0) return null;

        var apply = music.Apply is { Count: > 0 } ? music.Apply : null;
        return new MusicPlan(
            tracks,
            occurrences,
            NormalizeVolume(music.Volume),
            Fades.Normalize(music.Fade),
            apply);
    }

    public static string BuildFilterGraph(
        IReadOnlyList<ConcatClip> clips,
        int width,
        int height,
        int fps = 30,
        string pixelFormat = "yuv420p",
        FadeSettings? fade = null,
        double? totalDuration = null,
        MusicPlan? music = null)
    {
        var total = totalDuration ?? TotalDuration(clips);
        var plan = music is { Occurrences.Count: > 0 } ? music : null;
        var clipAudio = clips.Select(clip => clip.HasAudio && clip.IncludeAudio).ToList();
        var hasAudio = clipAudio.Any(flag => flag) || plan is not null;
        var chains = new List<string>();
        var concatInputs = new List<string>();
        var rate = Math.Clamp(fps, 1, 120);

        // Music first: one normalised, trimmed stream per occurrence, then the
        // playlist is joined, padded to the output length, levelled and faded.
        var musicSegments = new bool[clips.Count];
        var musicUses = 0;
        if (plan is not null)
        {
            var baseIndex = clips.Count;
            var labels = new List<string>(plan.Occurrences.Count);
            for (var index = 0; index < plan.Occurrences.Count; index++)
            {
                var length = Math.Max(0.01, plan.Occurrences[index].Duration).ToString("F3", CultureInfo.InvariantCulture);
                chains.Add(
                    $"[{baseIndex + index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo," +
                    $"asetpts=PTS-STARTPTS,atrim=0:{length},asetpts=PTS-STARTPTS[mu{index}]");
                labels.Add($"[mu{index}]");
            }

            var musicFade = Fades.AudioFilter(plan.Fade, total);
            chains.Add(
                $"{string.Concat(labels)}concat=n={plan.Occurrences.Count}:v=0:a=1," +
                $"apad,atrim=0:{F(total)},asetpts=PTS-STARTPTS," +
                $"volume={F(plan.Volume / 100.0)}" +
                (musicFade.Length > 0 ? "," + musicFade : "") +
                "[amusic]");

            for (var index = 0; index < clips.Count; index++)
            {
                // No Apply list means the music covers every segment.
                musicSegments[index] = plan.Apply is null || index >= plan.Apply.Count || plan.Apply[index];
            }

            musicUses = musicSegments.Count(flag => flag);
            if (musicUses > 1)
            {
                var splitLabels = new List<string>(musicUses);
                for (var index = 0; index < musicUses; index++) splitLabels.Add($"[ams{index}]");
                chains.Add($"[amusic]asplit={musicUses}{string.Concat(splitLabels)}");
            }
        }

        var start = 0.0;
        var musicSlot = 0;
        for (var index = 0; index < clips.Count; index++)
        {
            var clip = clips[index];
            chains.Add(
                $"[{index}:v]scale={width}:{height}:force_original_aspect_ratio=decrease," +
                $"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black," +
                $"setsar=1,fps={rate},format={pixelFormat}[v{index}]");

            var duration = Math.Max(0.01, clip.Duration);
            if (!hasAudio)
            {
                concatInputs.Add($"[v{index}]");
                start += duration;
                continue;
            }

            var durationText = F(duration);
            var withMusic = plan is not null && musicSegments[index];
            var original = withMusic ? $"ao{index}" : $"a{index}";
            if (clipAudio[index])
            {
                // Pad then trim so the audio of every segment has exactly the clip length:
                // the concat filter wants matching streams.
                chains.Add(
                    $"[{index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo," +
                    $"apad,atrim=0:{durationText},asetpts=PTS-STARTPTS[{original}]");
            }
            else
            {
                chains.Add(
                    $"anullsrc=channel_layout=stereo:sample_rate=48000:d={durationText},asetpts=PTS-STARTPTS[{original}]");
            }

            if (withMusic)
            {
                var source = musicUses > 1 ? $"[ams{musicSlot}]" : "[amusic]";
                chains.Add($"{source}atrim={F(start)}:{F(start + duration)},asetpts=PTS-STARTPTS[am{index}]");
                chains.Add($"[{original}][am{index}]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a{index}]");
                musicSlot += 1;
            }

            concatInputs.Add($"[v{index}][a{index}]");
            start += duration;
        }

        chains.Add(
            $"{string.Concat(concatInputs)}concat=n={clips.Count}:v=1:a={(hasAudio ? 1 : 0)}[vout]{(hasAudio ? "[aout]" : "")}");

        // Fades apply once, on the joined result, never on the individual clips.
        var videoFade = Fades.VideoFilter(fade, total);
        if (videoFade.Length > 0) chains.Add($"[vout]{videoFade}[vf]");
        if (hasAudio)
        {
            var audioFade = Fades.AudioFilter(fade, total);
            if (audioFade.Length > 0) chains.Add($"[aout]{audioFade}[afout]");
        }

        return string.Join(";", chains);
    }

    public static ConcatPlan BuildArgs(
        IReadOnlyList<string> inputs,
        IReadOnlyList<ConcatClip> clips,
        string output,
        ProcessingOptions processing,
        int? fps = null,
        FadeSettings? fade = null,
        ConcatMusic? music = null,
        Random? random = null)
    {
        var total = TotalDuration(clips);
        var plan = BuildMusicPlan(music, total, random);
        var hasAudio = clips.Any(clip => clip.HasAudio && clip.IncludeAudio) || plan is not null;
        var (width, height) = TargetSize(clips);
        var rate = Math.Clamp(fps ?? processing.ConcatFps, 1, 120);
        var videoOut = Fades.VideoFilter(fade, total).Length > 0 ? "[vf]" : "[vout]";
        var audioOut = hasAudio && Fades.AudioFilter(fade, total).Length > 0 ? "[afout]" : "[aout]";

        var args = new List<string> { "-hide_banner" };
        foreach (var input in inputs) args.AddRange(["-i", input]);
        if (plan is not null)
        {
            foreach (var occurrence in plan.Occurrences)
                args.AddRange(["-i", plan.Tracks[occurrence.TrackIndex].Path]);
        }

        args.AddRange([
            "-filter_complex",
            BuildFilterGraph(clips, width, height, rate, processing.PixelFormat, fade, total, plan),
            "-map", videoOut,
        ]);
        if (hasAudio) args.AddRange(["-map", audioOut]);

        args.AddRange([
            "-c:v", processing.VideoCodec,
            "-preset", processing.Preset,
            "-crf", processing.Crf.ToString(CultureInfo.InvariantCulture),
            "-pix_fmt", processing.PixelFormat,
            "-r", rate.ToString(CultureInfo.InvariantCulture),
        ]);
        if (hasAudio) args.AddRange(["-c:a", processing.AudioCodec, "-b:a", processing.AudioBitrate]);
        if (processing.Threads > 0) args.AddRange(["-threads", processing.Threads.ToString(CultureInfo.InvariantCulture)]);

        args.AddRange(["-movflags", "+faststart", "-map_metadata", "-1", "-y", output]);
        return new ConcatPlan(args, total);
    }

    private static string F(double value) => value.ToString("F3", CultureInfo.InvariantCulture);

    private static int Even(int value)
    {
        var rounded = Math.Max(2, (int)Math.Round((double)Math.Max(2, value)));
        return Math.Max(2, (int)Math.Round(rounded / 2.0) * 2);
    }
}
