import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isSupportedH3VideoModel,
  mapVideoParams,
  resolveH3VideoModelRoute
} from '../video_param_mapper.js';

const baseParams = {
  duration: 10,
  resolution: '1080P',
  aspectRatio: '16:9',
  mode: 'auto',
  sound: false,
  enhancePrompt: false
};

test('H3 route aliases are recognized without becoming raw API model names', () => {
  assert.equal(isSupportedH3VideoModel('minimax-h3-api'), true);
  assert.equal(isSupportedH3VideoModel('minimax-h3-Ref-api'), true);
  assert.equal(isSupportedH3VideoModel('hailuo-h3-shouweizhen'), true);
  assert.equal(isSupportedH3VideoModel('unrelated-video-model'), false);
});

test('minimax-h3-api routes text and ordered frames to split APIs', () => {
  assert.equal(
    resolveH3VideoModelRoute('minimax-h3-api', {}, baseParams).model,
    'hailuo-h3'
  );
  assert.equal(
    resolveH3VideoModelRoute('minimax-h3-api', { images: ['first.jpg'] }, baseParams).model,
    'hailuo-h3-shouweizhen'
  );
  assert.equal(
    resolveH3VideoModelRoute('minimax-h3-api', { images: ['first.jpg', 'last.jpg'] }, baseParams).model,
    'hailuo-h3-shouweizhen'
  );
  assert.throws(
    () => resolveH3VideoModelRoute('minimax-h3-api', { videos: ['motion.mp4'] }, baseParams),
    /minimax-h3-Ref-api/
  );
});

test('minimax-h3-Ref-api selects image-only or multimodal reference API', () => {
  assert.equal(
    resolveH3VideoModelRoute('minimax-h3-Ref-api', { images: ['look.jpg'] }, baseParams).model,
    'hailuo-h3-cankaosheng'
  );
  assert.equal(
    resolveH3VideoModelRoute('minimax-h3-Ref-api', { videos: ['motion.mp4'] }, baseParams).model,
    'hailuo-h3-quannengcankao'
  );
  assert.equal(
    resolveH3VideoModelRoute('minimax-h3-Ref-api', { images: ['look.jpg'], audio: ['rhythm.mp3'] }, baseParams).model,
    'hailuo-h3-quannengcankao'
  );
  assert.throws(
    () => resolveH3VideoModelRoute('minimax-h3-Ref-api', { audio: ['rhythm.mp3'] }, baseParams),
    /不能只使用音频/
  );
});

test('direct split model names bypass routing but retain validation', () => {
  const direct = resolveH3VideoModelRoute(
    'hailuo-h3-cankaosheng',
    { images: ['a.jpg', 'b.jpg'] },
    { ...baseParams, mode: 'quality', aspectRatio: 'adaptive' }
  );
  assert.equal(direct.model, 'hailuo-h3-cankaosheng');
  assert.equal(direct.routed, false);
  assert.throws(
    () => resolveH3VideoModelRoute('hailuo-h3', { images: ['not-allowed.jpg'] }, baseParams),
    /纯文生视频/
  );
  assert.throws(
    () => resolveH3VideoModelRoute('hailuo-h3', {}, { ...baseParams, duration: 3 }),
    /4–15/
  );
  assert.throws(
    () => resolveH3VideoModelRoute('hailuo-h3', {}, { ...baseParams, resolution: '4K' }),
    /不支持分辨率/
  );
});

test('split H3 APIs map speed mode and media parameter names', () => {
  assert.deepEqual(
    mapVideoParams('hailuo-h3', baseParams),
    {
      duration: 10,
      resolution: '1080P',
      aspect_ratio: '16:9',
      version: 'default'
    }
  );

  const firstLast = mapVideoParams('hailuo-h3-shouweizhen', {
    ...baseParams,
    mode: 'fast',
    images: ['first.jpg', 'last.jpg']
  });
  assert.deepEqual(firstLast.images, ['first.jpg', 'last.jpg']);
  assert.equal(firstLast.version, 'fast');
  assert.equal('aspect_ratio' in firstLast, false);

  const allReference = mapVideoParams('hailuo-h3-quannengcankao', {
    ...baseParams,
    mode: 'quality',
    images: ['look.jpg'],
    videos: ['motion.mp4'],
    audio: ['rhythm.mp3']
  });
  assert.deepEqual(allReference.image_url, ['look.jpg']);
  assert.deepEqual(allReference.video_url, ['motion.mp4']);
  assert.deepEqual(allReference.audio_url, ['rhythm.mp3']);
  assert.equal(allReference.version, 'medium');
  assert.equal('images' in allReference, false);
  assert.equal('videos' in allReference, false);
  assert.equal('audio' in allReference, false);
});

test('unified minimax-h3 keeps speed mode separate from h3Mode', () => {
  const route = resolveH3VideoModelRoute(
    'minimax-h3',
    { images: ['identity.jpg'], videos: ['motion.mp4'] },
    { ...baseParams, mode: 'quality', h3_mode: 'auto' }
  );
  assert.equal(route.model, 'minimax-h3');
  assert.equal(route.h3Mode, 'cankaosheng');

  const mapped = mapVideoParams('minimax-h3', {
    ...baseParams,
    mode: 'quality',
    h3Mode: route.h3Mode,
    images: ['identity.jpg'],
    videos: ['motion.mp4']
  });
  assert.equal(mapped.mode, 'cankaosheng');
  assert.equal('version' in mapped, false);
  assert.deepEqual(mapped.image_url, ['identity.jpg']);
  assert.deepEqual(mapped.video_url, ['motion.mp4']);
});

test('existing non-H3 video mapping remains intact', () => {
  const mapped = mapVideoParams('kling-v3-video', {
    duration: 10,
    resolution: '1080P',
    aspectRatio: '9:16',
    mode: 'quality',
    sound: false
  });
  assert.equal(mapped.duration, '10');
  assert.equal(mapped.mode, 'pro');
  assert.equal(mapped.aspect_ratio, '9:16');
  assert.equal('sound' in mapped, false);
});
