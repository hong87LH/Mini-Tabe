export const H3_API_ROUTE_MODELS = Object.freeze({
  firstLast: 'minimax-h3-api',
  reference: 'minimax-h3-Ref-api'
});

export const H3_API_DIRECT_MODELS = Object.freeze([
  'minimax-h3',
  'hailuo-h3',
  'hailuo-h3-shouweizhen',
  'hailuo-h3-cankaosheng',
  'hailuo-h3-quannengcankao'
]);

const H3_API_MODELS = new Set([
  H3_API_ROUTE_MODELS.firstLast.toLowerCase(),
  H3_API_ROUTE_MODELS.reference.toLowerCase(),
  ...H3_API_DIRECT_MODELS.map(model => model.toLowerCase())
]);

const H3_ASPECT_RATIOS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
const H3_REFERENCE_ASPECT_RATIOS = new Set([...H3_ASPECT_RATIOS, 'adaptive']);
const H3_SPLIT_RESOLUTIONS = new Set(['480P', '720P', '768P', '1080P', '2K', '4K']);
const H3_TEXT_RESOLUTIONS = new Set(['480P', '720P', '768P', '1080P', '2K']);
const H3_UNIFIED_RESOLUTIONS = new Set(['768P', '1080P', '2K', '4K']);

function h3Error(message, details = {}) {
  const error = new Error(message);
  error.code = 'INVALID_H3_VIDEO_CONFIG';
  error.details = details;
  return error;
}

function mediaCount(value) {
  return Array.isArray(value) ? value.length : 0;
}

function normalizeH3TaskMode(value, counts) {
  const raw = String(value || 'auto').trim().toLowerCase().replace(/[-\s]/g, '_');
  if (['shouweizhen', 'first_last', 'firstlast'].includes(raw)) return 'shouweizhen';
  if (['cankaosheng', 'reference', 'ref'].includes(raw)) return 'cankaosheng';
  if (raw !== 'auto') throw h3Error(`不支持的 H3 模式：${value}`, { parameter: 'h3Mode', value });
  if (counts.videos > 0 || counts.audio > 0 || counts.images > 2) return 'cankaosheng';
  return 'shouweizhen';
}

function normalizeH3Version(value) {
  const raw = String(value || 'auto').trim().toLowerCase();
  if (raw === 'auto' || raw === 'default') return 'default';
  if (raw === 'fast') return 'fast';
  if (raw === 'quality' || raw === 'medium') return 'medium';
  throw h3Error(`不支持的 H3 速度模式：${value}`, { parameter: 'mode', value });
}

function validateH3Media(model, counts, h3Mode) {
  if (counts.images > 9) throw h3Error('MiniMax H3 最多支持 9 张参考图片', { mediaType: 'image', count: counts.images, maximum: 9 });
  if (counts.videos > 3) throw h3Error('MiniMax H3 最多支持 3 个参考视频', { mediaType: 'video', count: counts.videos, maximum: 3 });
  if (counts.audio > 3) throw h3Error('MiniMax H3 最多支持 3 个参考音频', { mediaType: 'audio', count: counts.audio, maximum: 3 });

  if (model === 'hailuo-h3' && counts.total !== 0) {
    throw h3Error('hailuo-h3 是纯文生视频模型，不能传入参考媒体');
  }
  if (model === 'hailuo-h3-shouweizhen' && (counts.images < 1 || counts.images > 2 || counts.videos || counts.audio)) {
    throw h3Error('hailuo-h3-shouweizhen 需要 1–2 张有序图片，且不支持参考视频或音频');
  }
  if (model === 'hailuo-h3-cankaosheng' && (counts.images < 1 || counts.images > 9 || counts.videos || counts.audio)) {
    throw h3Error('hailuo-h3-cankaosheng 需要 1–9 张参考图片，且不支持视频或音频');
  }
  if (model === 'hailuo-h3-quannengcankao' && counts.images === 0 && counts.videos === 0) {
    throw h3Error('hailuo-h3-quannengcankao 至少需要一张图片或一个视频，音频不能单独使用');
  }
  if (model === 'minimax-h3' && h3Mode === 'shouweizhen' && (counts.images > 2 || counts.videos || counts.audio)) {
    throw h3Error('minimax-h3 的首尾帧模式最多接收 2 张图片，且不能混用参考视频或音频');
  }
  if (model === 'minimax-h3' && h3Mode === 'cankaosheng' && counts.total > 0 && counts.images === 0 && counts.videos === 0) {
    throw h3Error('minimax-h3 的参考模式不能只传音频');
  }
}

function validateH3CommonParams(model, params, h3Mode) {
  const duration = Number(params?.duration);
  if (!Number.isInteger(duration) || duration < 4 || duration > 15) {
    throw h3Error('MiniMax H3 时长必须是 4–15 秒的整数', { parameter: 'duration', value: params?.duration });
  }

  const resolution = String(params?.resolution || '').trim().toUpperCase();
  const resolutions = model === 'minimax-h3'
    ? H3_UNIFIED_RESOLUTIONS
    : model === 'hailuo-h3'
      ? H3_TEXT_RESOLUTIONS
      : H3_SPLIT_RESOLUTIONS;
  if (!resolutions.has(resolution)) {
    throw h3Error(`${model} 不支持分辨率 ${params?.resolution || '(空)'}`, { parameter: 'resolution', value: params?.resolution, allowed: [...resolutions] });
  }

  if (model !== 'minimax-h3') normalizeH3Version(params?.mode);

  const followsInputFrame = model === 'hailuo-h3-shouweizhen' || (model === 'minimax-h3' && h3Mode === 'shouweizhen');
  if (followsInputFrame) return;
  const aspectRatio = String(params?.aspectRatio || params?.aspect_ratio || '').trim().replace(/：/g, ':');
  const aspects = model === 'hailuo-h3' ? H3_ASPECT_RATIOS : H3_REFERENCE_ASPECT_RATIOS;
  if (!aspects.has(aspectRatio)) {
    throw h3Error(`${model} 不支持画幅 ${aspectRatio || '(空)'}`, { parameter: 'aspectRatio', value: aspectRatio, allowed: [...aspects] });
  }
}

export function isSupportedH3VideoModel(model) {
  return H3_API_MODELS.has(String(model || '').trim().toLowerCase());
}

export function isH3VideoRouteModel(model) {
  const normalized = String(model || '').trim().toLowerCase();
  return normalized === H3_API_ROUTE_MODELS.firstLast.toLowerCase()
    || normalized === H3_API_ROUTE_MODELS.reference.toLowerCase();
}

export function resolveH3VideoModelRoute(model, references = {}, params = {}) {
  const requestedModel = String(model || '').trim();
  const normalizedModel = requestedModel.toLowerCase();
  if (!isSupportedH3VideoModel(normalizedModel)) {
    return { requestedModel, model: requestedModel, routed: false, h3Mode: null };
  }

  const counts = {
    images: mediaCount(references.images),
    videos: mediaCount(references.videos),
    audio: mediaCount(references.audio)
  };
  counts.total = counts.images + counts.videos + counts.audio;

  let resolvedModel = normalizedModel;
  let h3Mode = null;
  if (normalizedModel === H3_API_ROUTE_MODELS.firstLast.toLowerCase()) {
    if (counts.videos || counts.audio || counts.images > 2) {
      throw h3Error('minimax-h3-api 只支持文生视频或 1–2 张图片的首尾帧生成；多媒体参考请使用 minimax-h3-Ref-api');
    }
    resolvedModel = counts.images === 0 ? 'hailuo-h3' : 'hailuo-h3-shouweizhen';
  } else if (normalizedModel === H3_API_ROUTE_MODELS.reference.toLowerCase()) {
    if (counts.total === 0) throw h3Error('minimax-h3-Ref-api 至少需要一种参考媒体');
    if (counts.images === 0 && counts.videos === 0) throw h3Error('minimax-h3-Ref-api 不能只使用音频参考');
    resolvedModel = counts.videos === 0 && counts.audio === 0
      ? 'hailuo-h3-cankaosheng'
      : 'hailuo-h3-quannengcankao';
  } else if (normalizedModel === 'minimax-h3') {
    h3Mode = normalizeH3TaskMode(params?.h3Mode ?? params?.h3_mode ?? params?.h3mode, counts);
  }

  validateH3Media(resolvedModel, counts, h3Mode);
  validateH3CommonParams(resolvedModel, params, h3Mode);
  return { requestedModel, model: resolvedModel, routed: resolvedModel !== normalizedModel, h3Mode, counts };
}

function mapH3VideoParams(model, params) {
  const mapped = { ...params };
  const h3Mode = mapped.h3Mode ?? mapped.h3_mode ?? mapped.h3mode;
  const aspectRatio = mapped.aspectRatio || mapped.aspect_ratio;
  const speedMode = mapped.mode;

  delete mapped.aspectRatio;
  delete mapped.h3Mode;
  delete mapped.h3_mode;
  delete mapped.h3mode;
  delete mapped.sound;
  delete mapped.enhancePrompt;
  delete mapped.offPeak;
  delete mapped.generate_audio;
  mapped.duration = Number(mapped.duration);

  if (model === 'minimax-h3') {
    mapped.mode = h3Mode;
    if (h3Mode === 'shouweizhen') {
      delete mapped.aspect_ratio;
      delete mapped.videos;
      delete mapped.audio;
    } else {
      if (aspectRatio) mapped.aspect_ratio = aspectRatio;
      if (mapped.images) mapped.image_url = mapped.images;
      if (mapped.videos) mapped.video_url = mapped.videos;
      if (mapped.audio) mapped.audio_url = mapped.audio;
      delete mapped.images;
      delete mapped.videos;
      delete mapped.audio;
    }
    return mapped;
  }

  delete mapped.mode;
  mapped.version = normalizeH3Version(speedMode);
  if (model === 'hailuo-h3-shouweizhen') {
    delete mapped.aspect_ratio;
  } else if (aspectRatio) {
    mapped.aspect_ratio = aspectRatio;
  }

  if (model === 'hailuo-h3') {
    delete mapped.images;
    delete mapped.videos;
    delete mapped.audio;
  } else if (model === 'hailuo-h3-cankaosheng') {
    delete mapped.videos;
    delete mapped.audio;
  } else if (model === 'hailuo-h3-quannengcankao') {
    if (mapped.images) mapped.image_url = mapped.images;
    if (mapped.videos) mapped.video_url = mapped.videos;
    if (mapped.audio) mapped.audio_url = mapped.audio;
    delete mapped.images;
    delete mapped.videos;
    delete mapped.audio;
  }
  return mapped;
}

export function mapVideoParams(model, params) {
  if (!params) return {};
  
  const mapped = { ...params };
  const mode = params.mode;
  const resolution = params.resolution;
  const duration = params.duration;
  const aspect_ratio = params.aspectRatio || params.aspect_ratio;
  const sound = params.sound;
  const enhancePrompt = params.enhancePrompt;
  const offPeak = params.offPeak;

  // Clean up uniform keys to avoid sending them if not needed
  delete mapped.aspectRatio; 
  delete mapped.enhancePrompt;
  delete mapped.offPeak;
  // keep duration, mode, resolution, sound for now, we will delete/remap them per model

  if (H3_API_DIRECT_MODELS.includes(model)) {
     return mapH3VideoParams(model, params);
  }
  if (model.includes('veo3.1')) {
     if (model === 'veo3.1-lite') {
       if (resolution === '720P' || resolution === '1080P' || resolution === 'sd') {
          mapped.quality = 'sd';
       } else if (resolution === '4K' || resolution === '4k') {
          mapped.quality = '4k';
       }
     } else {
       // veo3.1 or veo3.1-4k
       if (mode === 'fast') mapped.generation_mode = 'fast';
       else if (mode === 'standard' || mode === 'std' || !mode) mapped.generation_mode = 'null';
       else if (mode === 'pro' || mode === 'quality') mapped.generation_mode = 'pro';
       else if (mode === 'components') mapped.generation_mode = 'components';
       else mapped.generation_mode = mode; // fallback to user provided mode string
       
       if (params.enableUpsample) {
          mapped.enable_upsample = params.enableUpsample ? "true" : "false";
          delete mapped.enableUpsample;
       }
     }
     
     if (aspect_ratio) mapped.aspect_ratio = aspect_ratio;
     
     // veo takes enhance_prompt as boolean or string? "true" / "false"
     if (enhancePrompt !== undefined) {
         mapped.enhance_prompt = enhancePrompt ? "true" : "false";
     }
     
     // Clean up unused global parameters for Veo series
     delete mapped.mode;
     delete mapped.duration;
     delete mapped.resolution;
  } 
  else if (model === 'grok-video-3' || model === 'grok-imagine-video-1.5-preview') {
      if (model === 'grok-video-3') {
          if (aspect_ratio) mapped.aspect_ratio = aspect_ratio;
          mapped.size = "720P";                              // 锁定 720P
          if (duration) mapped.duration = Number(duration) <= 6 ? "6" : "10";  // 近似映射
      }
      else if (model === 'grok-imagine-video-1.5-preview') {
          if (aspect_ratio) mapped.aspect_ratio = aspect_ratio;
          if (resolution) mapped.resolution = resolution.toLowerCase();  // 转小写
          if (duration) mapped.duration = String(duration);    // 1-15s 直传
      }

      // Grok 通用清理
      delete mapped.mode;
      delete mapped.sound;
      delete mapped.generate_audio;
      
      if (model === 'grok-video-3') {
          delete mapped.resolution; // grok-video-3 的 resolution 已被转成 size
      }
      if (model === 'grok-imagine-video-1.5-preview') {
          delete mapped.size;
          delete mapped.enhance_prompt;
      }
  }
  else if (model.includes('viduq3')) {
     // vidu series
     if (mode === 'turbo' || mode === 'fast') mapped.model_variant = 'turbo';
     else if (mode === 'pro' || mode === 'quality') mapped.model_variant = 'pro';
     
     if (aspect_ratio) mapped.aspect_ratio = aspect_ratio;
     if (resolution) mapped.resolution = resolution;
     if (duration) mapped.duration = String(duration);
     if (offPeak !== undefined) mapped.off_peak = offPeak ? "true" : "false";
     
     if (model === 'viduq3-cankaosheng') {
         if (mode === 'turbo' || mode === 'fast' || mode === 'std') mapped.model_version = 'viduq3';
         else if (mode === 'pro' || mode === 'quality') mapped.model_version = 'viduq3-mix';
         delete mapped.model_variant;
     }
     delete mapped.mode;
  }
  else if (model === 'vidu-mv') {
     if (aspect_ratio) mapped.aspect_ratio = aspect_ratio;
     if (resolution) mapped.resolution = resolution;
     if (mapped.audio && Array.isArray(mapped.audio) && mapped.audio.length > 0) {
         mapped.audio_url = mapped.audio[0];
         delete mapped.audio;
     }
     // custom lip_sync and add_subtitle are passed via params
     if (params.lip_sync !== undefined) mapped.lip_sync = params.lip_sync ? "true" : "false";
     if (params.add_subtitle !== undefined) mapped.add_subtitle = params.add_subtitle ? "true" : "false";
     
     delete mapped.lip_sync;
     delete mapped.add_subtitle;
  }
  else if (model === 'kling-v3-video') {
     if (duration) mapped.duration = String(duration);
     if (mode === 'std' || mode === 'fast') mapped.mode = 'std';
     else if (mode === 'pro' || mode === 'quality') mapped.mode = 'pro';
     if (aspect_ratio) mapped.aspect_ratio = aspect_ratio;
  }
  else if (model === 'doubao-seedance-1-5-pro-251215') {
     if (duration) mapped.audio_duration = String(duration);
     delete mapped.duration;
     if (resolution) mapped.resolution = resolution;
     if (aspect_ratio) mapped.ratio = aspect_ratio;
     delete mapped.aspect_ratio;
     if (sound !== undefined) mapped.generate_audio = sound ? "true" : "false";
  }

  // Common cleanups
  if (mapped.sound !== undefined) delete mapped.sound;
  
  return mapped;
}
