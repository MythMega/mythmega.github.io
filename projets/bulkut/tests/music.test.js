import assert from 'node:assert/strict';
import test from 'node:test';

import { MUSIC_VOLUME_DEFAULT, normalizeMusic, normalizeVolume } from '../script/core/music.js';
import {
  buildConcatArgs,
  buildConcatFilterGraph,
  buildMusicPlan,
  planMusicOccurrences,
} from '../script/features/shared/concat.js';

const PROCESSING = {
  videoCodec: 'libx264',
  preset: 'veryfast',
  crf: 23,
  pixelFormat: 'yuv420p',
  audioCodec: 'aac',
  audioBitrate: '128k',
  concatFps: 30,
};

test('music defaults: loop on, shuffle off, 10% volume, apply on intro and outro', () => {
  const music = normalizeMusic(undefined);
  assert.equal(music.loop, true);
  assert.equal(music.shuffle, false);
  assert.equal(music.volume, MUSIC_VOLUME_DEFAULT);
  assert.equal(music.volume, 10);
  assert.deepEqual(music.fade, { audio: 'none', video: 'none', duration: 1 });
  assert.equal(music.applyIntro, true);
  assert.equal(music.applyOutro, true);
  assert.equal('tracks' in music, false);

  assert.equal(normalizeVolume(250), 100);
  assert.equal(normalizeVolume(-5), 0);
  assert.equal(normalizeVolume('nope'), 10);

  const custom = normalizeMusic({
    loop: false,
    shuffle: true,
    volume: 35,
    fade: { audio: 'both', duration: 0.4 },
    applyIntro: false,
    applyOutro: false,
  });
  assert.equal(custom.loop, false);
  assert.equal(custom.shuffle, true);
  assert.equal(custom.volume, 35);
  assert.equal(custom.fade.audio, 'both');
  assert.equal(custom.fade.duration, 0.4);
  assert.equal(custom.applyIntro, false);
  assert.equal(custom.applyOutro, false);
});

test('playlist occurrences loop, trim the last one and ignore empty tracks', () => {
  const tracks = [{ duration: 2 }, { duration: 0 }, { duration: 1.5 }];

  const looped = planMusicOccurrences(tracks, 5, { loop: true });
  assert.deepEqual(looped, [
    { trackIndex: 0, duration: 2 },
    { trackIndex: 2, duration: 1.5 },
    { trackIndex: 0, duration: 1.5 },
  ]);

  const once = planMusicOccurrences(tracks, 10, { loop: false });
  assert.deepEqual(once, [
    { trackIndex: 0, duration: 2 },
    { trackIndex: 2, duration: 1.5 },
  ]);
});

test('shuffle uses the injected random source', () => {
  const tracks = [{ duration: 1 }, { duration: 1 }, { duration: 1 }];
  const shuffled = planMusicOccurrences(tracks, 3, { loop: false, shuffle: true, random: () => 0 });
  // random()=0 always swaps with the first slot: [1,2,0] after the two passes.
  assert.deepEqual(
    shuffled.map((entry) => entry.trackIndex),
    [1, 2, 0],
  );
});

test('music is mixed into the audio track in addition to the original sound', () => {
  const clips = [
    { hasAudio: true, duration: 2, width: 640, height: 360 },
    { hasAudio: true, duration: 3, width: 640, height: 360 },
  ];
  const plan = buildMusicPlan(
    { tracks: [{ path: '/m/song.mp3', duration: 2.5 }], loop: true, volume: 10 },
    5,
  );

  assert.equal(plan.occurrences.length, 2);
  const graph = buildConcatFilterGraph(clips, {
    width: 640,
    height: 360,
    duration: 5,
    music: plan,
  });

  assert.match(graph, /\[2:a\]aresample=48000/);
  assert.match(graph, /atrim=0:2\.500,asetpts=PTS-STARTPTS\[mu0\]/);
  assert.match(graph, /atrim=0:2\.500,asetpts=PTS-STARTPTS\[mu1\]/);
  assert.match(graph, /\[mu0\]\[mu1\]concat=n=2:v=0:a=1,apad,atrim=0:5\.000,asetpts=PTS-STARTPTS,volume=0\.100\[amusic\]/);
  assert.match(graph, /\[amusic\]asplit=2\[ams0\]\[ams1\]/);
  assert.match(graph, /\[ams0\]atrim=0\.000:2\.000,asetpts=PTS-STARTPTS\[am0\]/);
  assert.match(graph, /\[ao0\]\[am0\]amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[a0\]/);
  assert.match(graph, /\[ams1\]atrim=2\.000:5\.000,asetpts=PTS-STARTPTS\[am1\]/);
  assert.match(graph, /concat=n=2:v=1:a=1\[vout\]\[aout\]/);
});

test('music fade and apply flags are honoured, and muted clips become silence', () => {
  const clips = [
    { hasAudio: true, duration: 2, width: 640, height: 360, includeAudio: false },
    { hasAudio: true, duration: 3, width: 640, height: 360 },
  ];
  const plan = buildMusicPlan(
    {
      tracks: [{ path: '/m/a.mp3', duration: 10 }],
      loop: false,
      volume: 50,
      fade: { audio: 'both', duration: 0.5 },
      apply: [false, true],
    },
    5,
  );

  const graph = buildConcatFilterGraph(clips, {
    width: 640,
    height: 360,
    duration: 5,
    music: plan,
  });

  // First clip has its sound muted: silence instead of its audio track.
  assert.match(graph, /anullsrc=channel_layout=stereo:sample_rate=48000:d=2\.000,asetpts=PTS-STARTPTS\[a0\]/);
  assert.doesNotMatch(graph, /\[0:a\]aresample/);
  // Music does not play over the first segment, so no split is needed.
  assert.doesNotMatch(graph, /asplit/);
  assert.match(graph, /volume=0\.500,afade=t=in:st=0:d=0\.500,afade=t=out:st=4\.500:d=0\.500\[amusic\]/);
  assert.match(graph, /\[amusic\]atrim=2\.000:5\.000,asetpts=PTS-STARTPTS\[am1\]/);
  assert.match(graph, /\[1:a\]aresample=48000/);
});

test('music-only output creates an audio track, and args list every occurrence', () => {
  const clips = [{ hasAudio: false, duration: 4, width: 640, height: 360 }];
  const { args, duration } = buildConcatArgs({
    inputs: ['/in/clip.mp4'],
    clips,
    output: 'out.mp4',
    processing: PROCESSING,
    music: {
      tracks: [
        { path: '/m/a.mp3', duration: 1.5 },
        { path: '/m/b.mp3', duration: 2 },
      ],
      loop: true,
      volume: 20,
    },
    random: () => 0,
  });

  assert.equal(duration, 4);
  const inputs = args.reduce(
    (found, value, index) => (value === '-i' ? [...found, args[index + 1]] : found),
    [],
  );
  // 1.5 + 2 covers 3.5 s of the 4 s output: the first track starts again for 0.5 s.
  assert.deepEqual(inputs, ['/in/clip.mp4', '/m/a.mp3', '/m/b.mp3', '/m/a.mp3']);
  assert.ok(args.includes('[aout]'));
  assert.ok(args.includes('-c:a'));
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /anullsrc=channel_layout=stereo:sample_rate=48000:d=4\.000,asetpts=PTS-STARTPTS\[ao0\]/);
  assert.match(graph, /\[ao0\]\[am0\]amix=inputs=2/);
  assert.match(graph, /volume=0\.200\[amusic\]/);
});
