using Bulkut.Core.Models;
using Bulkut.Core.Services;
using Xunit;

namespace Bulkut.Tests;

public sealed class IntroOutroAutocutTests
{
    private static string NewDirectory() =>
        Path.Combine(Path.GetTempPath(), "bulkut-tests", Guid.NewGuid().ToString("N"));

    [Fact]
    public void DefaultsToDisabledWithTheStandardAutocutValues()
    {
        var directory = NewDirectory();
        try
        {
            var settings = new SettingsStore(new AppAssets(), directory);
            var autocut = settings.Params.IntroOutro.Autocut;

            Assert.False(autocut.Enabled);
            Assert.Equal(-30, autocut.ThresholdDb);
            Assert.Equal(0.15, autocut.PreCut);
            Assert.Equal(0.2, autocut.PostCut);
            Assert.Equal(0.25, autocut.MinClipDuration);
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public void ClampsTheAutocutValuesAndKeepsThemAcrossReloads()
    {
        var directory = NewDirectory();
        try
        {
            var settings = new SettingsStore(new AppAssets(), directory);
            settings.Params.IntroOutro.Autocut = new IntroOutroAutocutSettings
            {
                Enabled = true,
                ThresholdDb = 40,
                PreCut = -5,
                PostCut = 99,
                MinClipDuration = 0.6,
            };
            settings.Save();

            var reloaded = new SettingsStore(new AppAssets(), directory);
            var autocut = reloaded.Params.IntroOutro.Autocut;
            Assert.True(autocut.Enabled);
            Assert.Equal(-5, autocut.ThresholdDb);
            Assert.Equal(0, autocut.PreCut);
            Assert.Equal(2, autocut.PostCut);
            Assert.Equal(0.6, autocut.MinClipDuration);

            // Cloning must keep the Intro/Outro type and its autocut values.
            var clone = reloaded.Params.Clone();
            Assert.Equal(0.6, clone.IntroOutro.Autocut.MinClipDuration);
            Assert.True(clone.IntroOutro.Autocut.Enabled);
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }
}
