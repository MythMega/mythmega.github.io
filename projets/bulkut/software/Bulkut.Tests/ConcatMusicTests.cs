using Bulkut.Core.Features;
using Bulkut.Core.Models;
using Bulkut.Core.Services;
using Xunit;

namespace Bulkut.Tests;

public sealed class ConcatMusicTests
{
    private static readonly ProcessingOptions Processing = new()
    {
        VideoCodec = "libx264",
        Preset = "veryfast",
        Crf = 23,
        PixelFormat = "yuv420p",
        AudioCodec = "aac",
        AudioBitrate = "128k",
        ConcatFps = 30,
    };

    [Fact]
    public void SettingsDefaultsToTenPercentLoopAndApplyOnBothEdges()
    {
        var directory = Path.Combine(Path.GetTempPath(), "bulkut-tests", Guid.NewGuid().ToString("N"));
        try
        {
            var settings = new SettingsStore(new AppAssets(), directory);
            foreach (var music in new[] { settings.Params.Collage.Music, settings.Params.IntroOutro.Music })
            {
                Assert.True(music.Loop);
                Assert.False(music.Shuffle);
                Assert.Equal(10, music.Volume);
                Assert.Equal("none", music.Fade.Audio);
                Assert.Equal("none", music.Fade.Video);
                Assert.Equal(1, music.Fade.Duration);
                Assert.True(music.ApplyIntro);
                Assert.True(music.ApplyOutro);
            }
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public void SettingsClampVolumeAndKeepMusicFavoritesFree()
    {
        var directory = Path.Combine(Path.GetTempPath(), "bulkut-tests", Guid.NewGuid().ToString("N"));
        try
        {
            var settings = new SettingsStore(new AppAssets(), directory);
            settings.Params.Collage.Music.Volume = 250;
            settings.Params.Collage.Music.Fade = new FadeSettings { Audio = "BOTH", Video = "in", Duration = 9 };
            settings.Params.Collage.Music.Tracks = [" C:\\music\\a.mp3 ", "c:\\music\\A.mp3", "", "  "];
            settings.Save();

            var reloaded = new SettingsStore(new AppAssets(), directory);
            var music = reloaded.Params.Collage.Music;
            Assert.Equal(100, music.Volume);
            Assert.Equal("both", music.Fade.Audio);
            Assert.Equal("none", music.Fade.Video);
            Assert.Equal(1, music.Fade.Duration);
            Assert.Equal(["C:\\music\\a.mp3"], music.Tracks);

            reloaded.Params.Collage.Music.Volume = -20;
            reloaded.Save();
            Assert.Equal(0, new SettingsStore(new AppAssets(), directory).Params.Collage.Music.Volume);
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public void PlaylistLoopsTrimsTheLastOccurrenceAndSkipsEmptyTracks()
    {
        var tracks = new List<ConcatMusicTrack>
        {
            new("a.mp3", 2),
            new("empty.mp3", 0),
            new("b.mp3", 1.5),
        };

        var looped = Concat.PlanOccurrences(tracks, 5, loop: true, shuffle: false);
        Assert.Equal(3, looped.Count);
        Assert.Equal(new MusicOccurrence(0, 2), looped[0]);
        Assert.Equal(new MusicOccurrence(2, 1.5), looped[1]);
        Assert.Equal(new MusicOccurrence(0, 1.5), looped[2]);

        var once = Concat.PlanOccurrences(tracks, 10, loop: false, shuffle: false);
        Assert.Equal(2, once.Count);
    }

    [Fact]
    public void ShuffleUsesTheInjectedRandom()
    {
        var tracks = new List<ConcatMusicTrack> { new("a.mp3", 1), new("b.mp3", 1), new("c.mp3", 1) };
        var occurrences = Concat.PlanOccurrences(tracks, 3, loop: false, shuffle: true, new ZeroRandom());

        Assert.Equal([1, 2, 0], occurrences.Select(entry => entry.TrackIndex));
    }

    [Fact]
    public void MusicIsMixedIntoTheAudioTrackAlongsideTheOriginalSound()
    {
        var clips = new List<ConcatClip> { new(true, 2, 640, 360), new(true, 3, 640, 360) };
        var plan = Concat.BuildMusicPlan(
            new ConcatMusic([new ConcatMusicTrack("/m/song.mp3", 2.5)], Loop: true, Volume: 10),
            5);

        Assert.NotNull(plan);
        Assert.Equal(2, plan!.Occurrences.Count);

        var graph = Concat.BuildFilterGraph(clips, 640, 360, 30, "yuv420p", null, 5, plan);

        Assert.Contains("[2:a]aresample=48000", graph);
        Assert.Contains("atrim=0:2.500,asetpts=PTS-STARTPTS[mu0]", graph);
        Assert.Contains("atrim=0:2.500,asetpts=PTS-STARTPTS[mu1]", graph);
        Assert.Contains("[mu0][mu1]concat=n=2:v=0:a=1,apad,atrim=0:5.000,asetpts=PTS-STARTPTS,volume=0.100[amusic]", graph);
        Assert.Contains("[amusic]asplit=2[ams0][ams1]", graph);
        Assert.Contains("[ams0]atrim=0.000:2.000,asetpts=PTS-STARTPTS[am0]", graph);
        Assert.Contains("[ao0][am0]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a0]", graph);
        Assert.Contains("[ams1]atrim=2.000:5.000,asetpts=PTS-STARTPTS[am1]", graph);
        Assert.Contains("concat=n=2:v=1:a=1[vout][aout]", graph);
    }

    [Fact]
    public void MutedClipsBecomeSilenceAndApplyFlagsSkipSegments()
    {
        var clips = new List<ConcatClip>
        {
            new(true, 2, 640, 360, IncludeAudio: false),
            new(true, 3, 640, 360),
        };
        var plan = Concat.BuildMusicPlan(
            new ConcatMusic(
                [new ConcatMusicTrack("/m/a.mp3", 10)],
                Loop: false,
                Volume: 50,
                Fade: new FadeSettings { Audio = "both", Duration = 0.5 },
                Apply: [false, true]),
            5);

        var graph = Concat.BuildFilterGraph(clips, 640, 360, 30, "yuv420p", null, 5, plan);

        Assert.Contains("anullsrc=channel_layout=stereo:sample_rate=48000:d=2.000,asetpts=PTS-STARTPTS[a0]", graph);
        Assert.DoesNotContain("[0:a]aresample", graph);
        Assert.DoesNotContain("asplit", graph);
        Assert.Contains("volume=0.500,afade=t=in:st=0:d=0.500,afade=t=out:st=4.500:d=0.500[amusic]", graph);
        Assert.Contains("[amusic]atrim=2.000:5.000,asetpts=PTS-STARTPTS[am1]", graph);
        Assert.Contains("[1:a]aresample=48000", graph);
    }

    [Fact]
    public void ArgsListEveryMusicOccurrenceAndKeepAudioForMusicOnlyOutput()
    {
        var clips = new List<ConcatClip> { new(false, 4, 640, 360) };
        var plan = Concat.BuildArgs(
            ["/in/clip.mp4"],
            clips,
            "out.mp4",
            Processing,
            music: new ConcatMusic(
                [new ConcatMusicTrack("/m/a.mp3", 1.5), new ConcatMusicTrack("/m/b.mp3", 2)],
                Loop: true,
                Volume: 20),
            random: new ZeroRandom());

        Assert.Equal(4, plan.Duration);
        var inputs = new List<string>();
        for (var index = 0; index < plan.Args.Count - 1; index++)
        {
            if (plan.Args[index] == "-i") inputs.Add(plan.Args[index + 1]);
        }
        // 1.5 + 2 covers 3.5 s of the 4 s output: the first track starts again for 0.5 s.
        Assert.Equal(["/in/clip.mp4", "/m/a.mp3", "/m/b.mp3", "/m/a.mp3"], inputs);
        Assert.Contains("[aout]", plan.Args);
        Assert.Contains("-c:a", plan.Args);
        var graph = plan.Args[plan.Args.ToList().IndexOf("-filter_complex") + 1];
        Assert.Contains("anullsrc=channel_layout=stereo:sample_rate=48000:d=4.000,asetpts=PTS-STARTPTS[ao0]", graph);
        Assert.Contains("[ao0][am0]amix=inputs=2", graph);
        Assert.Contains("volume=0.200[amusic]", graph);
    }

    private sealed class ZeroRandom : Random
    {
        public override int Next(int maxValue) => 0;
    }
}
