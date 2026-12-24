// Shared by the image UI and provider adapters. Missing settings preserve legacy defaults.
export function normalizeImageControls(params = {}) {
  const modeAliases = { auto: 'standard', high: 'enhanced', standard: 'standard', '标准': 'standard', enhanced: 'enhanced', '增强': 'enhanced', highspeed: 'enhanced', '极速': 'enhanced' };
  const qualityAliases = { auto: 'auto', '自动': 'auto', high: 'high', '高': 'high', max: 'max', '极致': 'max' };
  const mode = modeAliases[String(params.mode || 'standard').trim().toLowerCase()];
  const quality = qualityAliases[String(params.quality || 'auto').trim().toLowerCase()];
  if (!mode) throw new Error('图片生成模式须为 auto 或 high');
  if (!quality) throw new Error('图片画质须为 auto、high（高）或 max（极致）');
  return { mode, quality };
}

export const isNano2ImageModel = model => ['gemini-3.1-flash-image-preview', 'gemini-3.1-flash-image', 'banana-2', 'banana-2.1'].includes(normalizeLingwuModelName(model));
export const isBanana3ImageModel = model => normalizeLingwuModelName(model) === 'banana-3';
export const isTT25ImageModel = model => /^tt-image-2\.5(?:-(?:flare|sunburst))?(?:-token)?$/.test(normalizeLingwuModelName(model));
export const isTT26ImageModel = model => /^tt-image-2\.6(?:-guan)?$/.test(normalizeLingwuModelName(model));
export const isSeedream55ImageModel = model => normalizeLingwuModelName(model) === 'doubao-seedream-5-5-261028';
export const isMinimaxH3ImageModel = model => normalizeLingwuModelName(model) === 'minimax-h3-image';

const TT26_COMPLEXITY_ALIASES = {
  low: 'low', '低': 'low',
  medium: 'medium', mid: 'medium', '中': 'medium',
  high: 'high', '高': 'high'
};
const TT26_FORMAT_ALIASES = {
  png: 'png', '位图': 'png',
  jpeg: 'jpeg', jpg: 'jpeg',
  webp: 'webp',
  svg: 'svg', '矢量': 'svg', '矢量图': 'svg',
  gif: 'gif', '动图': 'gif'
};
const TT26_FRAME_COUNTS = new Set([4, 6, 9, 12, 16]);
const TT26_FRAME_DURATIONS = new Set([100, 200, 300, 500, 1000]);
const BANANA3_THINKING_ALIASES = {
  minimal: 'minimal', '最低': 'minimal', '简洁': 'minimal',
  medium: 'medium', mid: 'medium', '中': 'medium', '中等': 'medium',
  high: 'high', '高': 'high'
};
const BANANA3_BACKGROUND_ALIASES = {
  auto: 'AUTO', '自动': 'AUTO',
  opaque: 'OPAQUE', '不透明': 'OPAQUE',
  transparent: 'TRANSPARENT', '透明': 'TRANSPARENT', '透明背景': 'TRANSPARENT'
};

function normalizeBooleanControl(value, fallback, label) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === false) return value;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on', '是', '开启'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off', '否', '关闭'].includes(normalized)) return false;
  throw new Error(`${label}须为 true 或 false`);
}

export function normalizeBanana3ImageControls(params = {}, normalizedMode = 'standard') {
  const thinkingRaw = String(params.thinkingLevel || '').trim().toLowerCase();
  const thinkingLevel = thinkingRaw
    ? BANANA3_THINKING_ALIASES[thinkingRaw]
    : (normalizedMode === 'enhanced' ? 'high' : 'minimal');
  if (!thinkingLevel) throw new Error('Banana 3 思考等级须为 minimal、medium 或 high');

  const backgroundRaw = String(params.background || 'AUTO').trim().toLowerCase();
  const background = BANANA3_BACKGROUND_ALIASES[backgroundRaw];
  if (!background) throw new Error('Banana 3 背景须为 AUTO、OPAQUE 或 TRANSPARENT');

  return {
    thinkingLevel,
    background,
    web_search: normalizeBooleanControl(params.webSearch ?? params.web_search, false, 'Banana 3 联网搜索')
  };
}

export function getTTImageModelCapabilities(model) {
  const normalized = normalizeLingwuModelName(model);
  if (isTT25ImageModel(normalized)) {
    return {
      family: 'tt-image-2.5',
      outputFormats: ['png', 'jpeg', 'webp'],
      supportsComplexity: false,
      supportsGifControls: false,
      billing: normalized.endsWith('-token') ? 'token' : 'per_call'
    };
  }
  if (isTT26ImageModel(normalized)) {
    return {
      family: 'tt-image-2.6',
      outputFormats: normalized.endsWith('-guan') ? ['png', 'jpeg', 'webp', 'gif'] : ['png', 'jpeg', 'webp', 'svg', 'gif'],
      supportsComplexity: true,
      supportsGifControls: true,
      billing: normalized.endsWith('-guan') ? 'token' : 'per_call'
    };
  }
  return null;
}

export function normalizeTT26ImageControls(params = {}, model = 'tt-image-2.6') {
  const capabilities = getTTImageModelCapabilities(model);
  if (!capabilities || capabilities.family !== 'tt-image-2.6') return {};

  const complexityRaw = String(params.complexity || 'medium').trim().toLowerCase();
  const complexity = TT26_COMPLEXITY_ALIASES[complexityRaw];
  if (!complexity) throw new Error('图片复杂度须为 low（低）、medium/mid（中）或 high（高）');

  const outputRaw = String(params.outputFormat || params.output_format || 'png').trim().toLowerCase().replace(/^\.+/, '');
  const outputFormat = TT26_FORMAT_ALIASES[outputRaw];
  if (!outputFormat || !capabilities.outputFormats.includes(outputFormat)) {
    throw new Error(`${model} 不支持输出格式 ${outputRaw || '空值'}；支持 ${capabilities.outputFormats.join(' / ')}`);
  }

  const out = { complexity, output_format: outputFormat };
  if (outputFormat === 'gif') {
    const frameCount = Number(params.frameCount ?? params.frame_count ?? 9);
    const frameDurationMs = Number(params.frameDurationMs ?? params.frame_duration_ms ?? 200);
    if (!TT26_FRAME_COUNTS.has(frameCount)) throw new Error('GIF 帧数须为 4、6、9、12 或 16');
    if (!TT26_FRAME_DURATIONS.has(frameDurationMs)) throw new Error('GIF 单帧时长须为 100、200、300、500 或 1000ms');
    out.frame_count = frameCount;
    out.frame_duration_ms = frameDurationMs;
  }
  return out;
}

export function listLingwuImageModelProfiles() {
  return [
    { family: 'banana-3', models: ['banana-3'], outputFormats: ['png'], controls: ['imageSize', 'aspectRatio', 'thinkingLevel', 'background', 'web_search'], maxReferenceImages: 14 },
    { family: 'seedream-5.5', models: ['doubao-seedream-5-5-261028'], outputFormats: ['png'], controls: ['size', 'aspect_ratio'], maxReferenceImages: 10 },
    { family: 'minimax-h3-image', models: ['minimax-h3-image'], outputFormats: ['png'], controls: ['version', 'aspect_ratio', 'resolution'], maxReferenceImages: 16 },
    { family: 'tt-image-2.5', models: ['tt-image-2.5', 'tt-image-2.5-flare', 'tt-image-2.5-sunburst', 'tt-image-2.5-token', 'tt-image-2.5-flare-token', 'tt-image-2.5-sunburst-token'], outputFormats: ['png', 'jpeg', 'webp'], controls: ['version', 'quality'] },
    { family: 'tt-image-2.6', models: ['tt-image-2.6'], outputFormats: ['png', 'jpeg', 'webp', 'svg', 'gif'], controls: ['version', 'quality', 'complexity', 'output_format', 'frame_count', 'frame_duration_ms'] },
    { family: 'tt-image-2.6', models: ['tt-image-2.6-guan'], outputFormats: ['png', 'jpeg', 'webp', 'gif'], controls: ['version', 'quality', 'complexity', 'output_format', 'frame_count', 'frame_duration_ms'] }
  ];
}

export function buildImageControlParams(model, params = {}, protocol = 'media') {
  const controls = normalizeImageControls(params);
  if (isBanana3ImageModel(model)) return normalizeBanana3ImageControls(params, controls.mode);
  if (isSeedream55ImageModel(model)) return { output_format: 'png' };
  if (isMinimaxH3ImageModel(model)) {
    return {
      version: controls.mode === 'enhanced' ? 'highspeed' : 'standard',
      output_format: 'png'
    };
  }
  if (isNano2ImageModel(model)) {
    const thinkingLevel = controls.mode === 'enhanced' ? 'high' : 'minimal';
    return protocol === 'gemini' ? { thinkingConfig: { thinkingLevel } } : { thinkingLevel };
  }
  if (isTT25ImageModel(model)) {
    // An explicitly selected variant remains the default until the user selects a mode.
    const version = params.mode ? (controls.mode === 'enhanced' ? 'sunburst' : 'flare')
      : /(?:^|-)sunburst(?:-|$)/.test(normalizeLingwuModelName(model)) ? 'sunburst' : 'flare';
    return { version, quality: controls.quality };
  }
  if (isTT26ImageModel(model)) {
    const version = controls.mode === 'enhanced' ? 'sunburst' : 'flare';
    return { version, quality: controls.quality, ...normalizeTT26ImageControls(params, model) };
  }
  // Unknown models keep explicit values; legacy tables do not gain new request keys.
  return { ...(params.mode ? { mode: controls.mode === 'enhanced' ? 'high' : 'auto' } : {}), ...(params.quality ? { quality: controls.quality } : {}) };
}

export const LEGACY_LINGWU_PROFILE = {
  id: 'legacy-lingwu-image-v1',
  requestMode: 'legacy-size',
  referenceProfileId: 'legacy-webp-q90-v1'
};

export const LINGWU_IMAGE_MODEL_PROFILES = {
  'banana-3': {
    id: 'lingwu-banana-3-per-call',
    requestMode: 'banana-3-media',
    referenceProfileId: 'gemini-jpeg-q95-v1',
    allowedImageSizes: ['1K', '2K', '4K', '8K'],
    allowedAspectRatios: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'],
    outputFormats: ['png'],
    maxReferenceImages: 14
  },
  'doubao-seedream-5-5-261028': {
    id: 'lingwu-doubao-seedream-5.5',
    requestMode: 'seedream-5.5-media',
    referenceProfileId: 'legacy-webp-q90-v1',
    allowedImageSizes: ['1K', '1.5K', '2K'],
    allowedAspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'],
    outputFormats: ['png'],
    maxReferenceImages: 10
  },
  'minimax-h3-image': {
    id: 'lingwu-minimax-h3-image',
    requestMode: 'minimax-h3-image-media',
    referenceProfileId: 'legacy-webp-q90-v1',
    allowedImageSizes: ['1K', '2K', '4K'],
    allowedAspectRatios: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:1', '1:3'],
    outputFormats: ['png'],
    maxReferenceImages: 16
  },
  'doubao-seedream-5-0-260128': {
    id: 'lingwu-doubao-seedream-5',
    requestMode: 'jimeng',
    referenceProfileId: 'legacy-webp-q90-v1',
    allowedImageSizes: ['2K', '3K'],
  },
  'banana-pro': {
    id: 'lingwu-gemini-pro-v1',
    requestMode: 'gemini-media',
    referenceProfileId: 'gemini-jpeg-q95-v1',
    allowedImageSizes: ['1K', '2K', '4K'],
    allowedAspectRatios: [
      '1:1',
      '2:3',
      '3:2',
      '3:4',
      '4:3',
      '4:5',
      '5:4',
      '9:16',
      '16:9',
      '21:9'
    ],
    maxReferenceImages: 14
  },

  'gemini-3.1-flash-image-preview': {
    id: 'lingwu-gemini-flash-v1',
    requestMode: 'gemini-media',
    referenceProfileId: 'gemini-jpeg-q95-v1',
    allowedImageSizes: ['1K', '2K', '4K'],
    allowedAspectRatios: [
      '1:1',
      '2:3',
      '3:2',
      '3:4',
      '4:3',
      '4:5',
      '5:4',
      '9:16',
      '16:9',
      '21:9'
    ],
    maxReferenceImages: 14
  }
};

export function normalizeLingwuModelName(model) {
  return String(model || '')
    .trim()
    .toLowerCase();
}

export function getLingwuImageModelProfile(model) {
  if (/^banana-(3|2\.1|2-lite)-flow$/i.test(String(model).trim())) return {
    id:'ps-flow', requestMode:'flow', allowedImageSizes:['1K','2K'],
    allowedAspectRatios:/lite/i.test(model) ? ['1:1','16:9','9:16','4:3','3:4'] : LINGWU_IMAGE_MODEL_PROFILES['banana-3'].allowedAspectRatios,
    outputFormats:['png'], maxReferenceImages:4
  };
  if (isTT25ImageModel(model)) return {
    id: 'lingwu-tt-image-2.5',
    requestMode: 'tt-media',
    referenceProfileId: 'legacy-webp-q90-v1',
    capabilities: getTTImageModelCapabilities(model)
  };
  if (isTT26ImageModel(model)) return {
    id: 'lingwu-tt-image-2.6',
    requestMode: 'tt-media',
    referenceProfileId: 'legacy-webp-q90-v1',
    capabilities: getTTImageModelCapabilities(model)
  };
  if (normalizeLingwuModelName(model) === 'banana-2.1') return {
    ...LINGWU_IMAGE_MODEL_PROFILES['gemini-3.1-flash-image-preview'],
    id: 'lingwu-banana-2.1',
    allowedAspectRatios: [...LINGWU_IMAGE_MODEL_PROFILES['gemini-3.1-flash-image-preview'].allowedAspectRatios, '1:4', '4:1', '1:8', '8:1']
  };
  if (isNano2ImageModel(model)) return { ...LINGWU_IMAGE_MODEL_PROFILES['gemini-3.1-flash-image-preview'], allowedImageSizes: ['0.5K','1K','2K','4K'] };
  return (
    LINGWU_IMAGE_MODEL_PROFILES[
      normalizeLingwuModelName(model)
    ] ||
    LEGACY_LINGWU_PROFILE
  );
}

export function normalizeGeminiImageSize(imageSize, profile = {}) {
  if (!imageSize) return '1K';
  const upper = String(imageSize).toUpperCase();
  if ((profile.allowedImageSizes || ['1K', '2K', '4K']).includes(upper)) return upper;
  return '1K';
}

export function normalizeGeminiAspectRatio(aspectRatio, profile) {
  if (!aspectRatio) return '1:1';
  const allowed = profile.allowedAspectRatios || ['1:1'];
  if (allowed.includes(aspectRatio)) return aspectRatio;
  // If not exactly matching, we could map it, but for now just fallback to 1:1 or return as is?
  // The plan just says `normalizeGeminiAspectRatio`.
  return aspectRatio; // Assuming exact match or let server handle
}

export function buildLegacyLingwuParams(input) {
  const params = { ...input };
  if (params.imageSize && params.aspectRatio && !params.size) {
      const key = `${params.imageSize}_${params.aspectRatio}`.toLowerCase();
      const EXACT_MAP = {
          "1k_1:1":  "1024x1024",
          "1k_2:3":  "1024x1536",
          "1k_3:2":  "1536x1024",
          "1k_3:4":  "960x1280",
          "1k_4:3":  "1280x960",
          "1k_9:16": "1088x1920",
          "1k_16:9": "1920x1088",
          "2k_1:1":  "2048x2048",
          "2k_2:3":  "2048x3072",
          "2k_3:2":  "3072x2048",
          "2k_3:4":  "1920x2560",
          "2k_4:3":  "2560x1920",
          "2k_9:16": "1440x2560",
          "2k_16:9": "2560x1440",
          "4k_1:1":  "2880x2880",
          "4k_2:3":  "2304x3456",
          "4k_3:2":  "3456x2304",
          "4k_3:4":  "2400x3200",
          "4k_4:3":  "3200x2400",
          "4k_9:16": "2160x3840",
          "4k_16:9": "3840x2160",
      };
      const APPROX_MAP = {
          "1k_21:9": "1920x1088",
          "1k_4:5":  "960x1280",
          "1k_5:4":  "1280x960",
          "1k_1:2":  "1024x1536",
          "1k_2:1":  "1536x1024",
          "2k_21:9": "2560x1440",
          "2k_4:5":  "1920x2560",
          "2k_5:4":  "2560x1920",
          "4k_21:9": "3840x2160",
          "4k_4:5":  "2400x3200",
          "4k_5:4":  "3200x2400",
      };
      params.size = EXACT_MAP[key] || APPROX_MAP[key] || (params.imageSize.includes('x') ? params.imageSize : "auto");
      delete params.imageSize;
      delete params.aspectRatio;
  }
  return params;
}


export function convert_to_jimeng(input) {
  const JIMENG_SIZE_MAP_5 = {
    "0.5K": "2K",
    "1K":   "2K",
    "2K":   "2K",
    "3K":   "3K",
    "4K":   "3K",
  };
  
  const params = { ...input };
  if (params.imageSize) {
    let sizeKey = String(params.imageSize).toUpperCase();
    params.size = JIMENG_SIZE_MAP_5[sizeKey] || "2K"; // Default to 2K if unknown
    delete params.imageSize;
  }
  if (params.aspectRatio) {
    params.aspect_ratio = params.aspectRatio;
    delete params.aspectRatio;
  }
  return params;
}

function normalizeProfileEnum(value, allowed, fallback) {
  const normalized = String(value || '').trim();
  return allowed.includes(normalized) ? normalized : fallback;
}

function assertReferenceImageLimit(params, profile) {
  if (Array.isArray(params.images) && params.images.length > profile.maxReferenceImages) {
    throw new Error(`${profile.id} 最多支持 ${profile.maxReferenceImages} 张参考图`);
  }
}

export function buildSeedream55Params(input, profile = LINGWU_IMAGE_MODEL_PROFILES['doubao-seedream-5-5-261028']) {
  const params = { ...input };
  assertReferenceImageLimit(params, profile);
  params.size = normalizeProfileEnum(String(params.size || params.imageSize || '').toUpperCase(), profile.allowedImageSizes, '2K');
  params.aspect_ratio = normalizeProfileEnum(params.aspect_ratio || params.aspectRatio, profile.allowedAspectRatios, '1:1');
  params.output_format = 'png';
  delete params.imageSize;
  delete params.aspectRatio;
  delete params.outputFormat;
  return params;
}

export function buildMinimaxH3ImageParams(input, profile = LINGWU_IMAGE_MODEL_PROFILES['minimax-h3-image']) {
  const params = { ...input };
  assertReferenceImageLimit(params, profile);
  params.resolution = normalizeProfileEnum(String(params.resolution || params.imageSize || '').toUpperCase(), profile.allowedImageSizes, '4K');
  params.aspect_ratio = normalizeProfileEnum(params.aspect_ratio || params.aspectRatio, profile.allowedAspectRatios, 'auto');
  params.output_format = 'png';
  params.version = params.version === 'highspeed' ? 'highspeed' : 'standard';
  delete params.imageSize;
  delete params.aspectRatio;
  delete params.outputFormat;
  return params;
}

export function buildBanana3Params(input, profile = LINGWU_IMAGE_MODEL_PROFILES['banana-3']) {
  const params = { ...input };
  assertReferenceImageLimit(params, profile);
  params.imageSize = normalizeProfileEnum(String(params.imageSize || '').toUpperCase(), profile.allowedImageSizes, '1K');
  params.aspectRatio = normalizeProfileEnum(params.aspectRatio, profile.allowedAspectRatios, '1:1');
  delete params.webSearch;
  delete params.output_format;
  return params;
}

export function buildLingwuImageParams({ model, params }) {
  const profile = getLingwuImageModelProfile(model);
  const input = { ...(params || {}) };
  
  const controlParams = buildImageControlParams(model, input);
  delete input.mode;
  delete input.quality;
  delete input.complexity;
  delete input.outputFormat;
  delete input.frameCount;
  delete input.frameDurationMs;
  delete input.thinkingLevel;
  delete input.background;
  delete input.webSearch;
  delete input.web_search;
  Object.assign(input, controlParams);


  if (profile.requestMode === 'gemini-media') {
    const imageSize = normalizeGeminiImageSize(input.imageSize, profile);
    const aspectRatio = normalizeGeminiAspectRatio(input.aspectRatio, profile);
    return {
      ...input,
      imageSize,
      aspectRatio
    };
  }

  if (profile.requestMode === 'banana-3-media') {
    return buildBanana3Params(input, profile);
  }

  if (profile.requestMode === 'jimeng') {
    return convert_to_jimeng(input);
  }

  if (profile.requestMode === 'seedream-5.5-media') {
    return buildSeedream55Params(input, profile);
  }

  if (profile.requestMode === 'minimax-h3-image-media') {
    return buildMinimaxH3ImageParams(input, profile);
  }

  if (profile.requestMode === 'tt-media' && input.output_format === 'gif') {
    delete input.imageSize;
    delete input.aspectRatio;
    delete input.size;
    delete input.aspect_ratio;
    delete input.resolution;
    return input;
  }

  return buildLegacyLingwuParams(input);
}
