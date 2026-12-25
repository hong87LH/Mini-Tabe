import { participates, recoverNamedGroups, isFirstNumbered, ungroupItem as stripLayer, layerSets, works, jobItems, cloneCellLayers } from '../../agent_api/layer_model.js';
import { Layers as ReviewLayers } from "lucide-react";
import { CombineLayers } from './CombineLayers';
import { renderLayerStrip, LayerBadge, useLayerPanel, stepWork, runLayers } from './LayerPanel';
import { exportPath, exportScopes, exportUnits, nameUnits, avoidGroupCollisions } from '../../agent_api/layer_export.js';
import { normalizeImageControls, buildImageControlParams, getLingwuImageModelProfile, getTTImageModelCapabilities, isBanana3ImageModel, isMinimaxH3ImageModel, isSeedream55ImageModel, isTT26ImageModel, listLingwuImageModelProfiles } from '../../lingwu_image_model_profiles.js';
import { isSupportedH3VideoModel } from '../../video_param_mapper.js';
import { composeLoraProfilePrompt, composeRegisteredWorkflowPrompt } from '../../comfyui/lora_prompt_policy.js';
import { getFirstRetouchSourceItem, getRetouchCropAspectRatio, nearestImageAspectRatio, imageRatioRequest, retouchReferenceImages } from '../lib/retouchAspectRatio.js';
import { reconcileNetworkJobCells } from '../lib/networkJobReconciliation';
import React, { useState, useRef, useEffect, useMemo, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Field, BaseRecord, GridData, SelectOption, FieldType, Attachment, MediaTrimData } from '../types';
import { FieldIcon } from './FieldIcon';
import { cn, getStringColor } from '../lib/utils';
import { Lock, Plus, GripVertical, ChevronDown, Check, Image as ImageIcon, X, Sparkles, ArrowDownUp, Trash2, Filter, Copy, Download, ChevronLeft, ChevronRight, EyeOff, Send, MessageSquare, MessageSquareText, Star, Loader2, Play, Music2, Crop, Expand, Palette, Link, Unlink, ClipboardCopy, ClipboardPaste, Maximize2, RefreshCw } from 'lucide-react';
import { reviewLocalPath, isReviewImage, isThumbnailVisible, refreshReviewImages, loadFreshReviewThumbnail, restoreCropViewport, SYSTEM_THUMBNAIL_SIZE, requestSystemThumbnail } from '../lib/reviewMedia';
import { applySmartCropMediaPatches, buildSmartCropCellUpdates, createSmartCropMediaPatches, isSmartCropImageItem, listSmartCropPresets, normalizeSmartCropItems, resolveSmartCropTargets, smartCropConstraintContract, smartCropPreviewEvidence, SmartCropActionError, solveSmartCropTargets, SmartCropPreset, SmartCropTarget } from '../lib/smartCrop';
import { getMediaFileInfo, isInlinePreviewableProfessionalMedia, isProfessionalMedia, isSupportedAttachmentFile, MEDIA_FILE_ACCEPT } from '../lib/mediaFileTypes';
import { useClickOutside } from '../hooks/useClickOutside';
import { Parser } from 'expr-eval';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  stripPreviewOnlyProps,
  normalizeAttachmentKey,
  mergeReviewProps,
  pickGlobalReviewProps,
  normalizeAttachmentItems,
  hydrateReviewProps,
  AttachmentReviewProps
} from '../lib/attachmentUtils';
import {
  buildOptionalMediaReferenceWarnings,
  isGenerationPreviewReady,
  parseResolvedLoraProfiles,
  validateSelectedWorkflowInputs,
  validateSelectedWorkflowLoraProfiles,
  validateSelectedWorkflowResolution
} from '../lib/generationPreviewPolicy';

import { FlowJobLabel, updateFlowWaiting } from './FlowJobLabel';

type NetworkJobCellItem = {
  type: 'networkJob';
  jobId: string;
};

function isNetworkJobCellItem(value: unknown): value is NetworkJobCellItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as any).type === 'networkJob' &&
    typeof (value as any).jobId === 'string'
  );
}

const normalizeProviderList = (value: any): any[] => {
  if (Array.isArray(value)) {
    return value.filter(Boolean);
  }

  return value ? [value] : [];
};

const parseProviderModels = (provider: any): string[] => {
  return [provider?.modelName, provider?.modelAliases]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map(model => model.trim())
    .filter(Boolean);
};

const parseProviderDisplayModels = (provider: any): string[] => {
  return String(provider?.modelName || '').split(',').map(model => model.trim()).filter(Boolean);
};

const isProviderEnabled = (provider: any): boolean => {
  return provider?.enabled !== false;
};

const getEnabledProviders = (value: any): any[] => {
  return normalizeProviderList(value).filter(isProviderEnabled);
};

const getAllConfiguredModels = (value: any): string[] => {
  return Array.from(
    new Set(
      getEnabledProviders(value).flatMap(parseProviderDisplayModels)
    )
  );
};

const findEnabledProviderForModel = (
  providerValue: any,
  modelName: string,
  categoryLabel: string,
  lang: 'en' | 'zh' = 'zh'
): any => {
  const enabledProviders = getEnabledProviders(providerValue);
  const normalizedModelName = String(modelName || '').trim().toLowerCase();
  const explicitMatches = enabledProviders.filter(provider => parseProviderDisplayModels(provider).some(value => value.toLowerCase() === normalizedModelName));
  const aliasMatches = enabledProviders.filter(provider =>
    String(provider?.modelAliases || '').split(',').map((value: string) => value.trim().toLowerCase()).filter(Boolean).includes(normalizedModelName)
  );
  const h3FallbackMatches = explicitMatches.length === 0 && aliasMatches.length === 0 && isSupportedH3VideoModel(modelName)
    ? enabledProviders.filter(provider => provider?.provider === 'lingwu')
    : [];
  const matches = explicitMatches.length > 0 ? explicitMatches : aliasMatches.length > 0 ? aliasMatches : h3FallbackMatches;

  if (matches.length === 0) {
    throw new Error(
      lang === 'en'
        ? `The model "${modelName}" has no enabled ${categoryLabel} API configuration. Open API Settings and enable the protocol you want to use.`
        : `模型“${modelName}”当前没有启用的${categoryLabel} API 配置。请前往“API 和模型配置”打开对应协议的眼睛。`
    );
  }

  if (matches.length > 1) {
    throw new Error(
      lang === 'en'
        ? `The model "${modelName}" has multiple enabled ${categoryLabel} API configurations. Open API Settings and click the protocol you want to use.`
        : `模型“${modelName}”同时启用了多个${categoryLabel} API 配置。请前往“API 和模型配置”，点击希望使用的协议。`
    );
  }

  return matches[0];
};


type RetouchImageResize = {
  width: number;
  height: number;
};

function normalizeLocalPathForStorage(value: unknown): string {
  let normalized = String(value || '').trim();
  if (!normalized) return '';

  if (/^file:\/\//i.test(normalized)) {
    normalized = normalized.replace(/^file:\/\//i, '');

    try {
      normalized = decodeURIComponent(normalized);
    } catch {
      // Keep the undecoded path if it contains invalid escape sequences.
    }

    // file:///C:/folder/file.png -> C:\folder\file.png
    if (/^\/[a-zA-Z]:[\\/]/.test(normalized)) {
      normalized = normalized.slice(1);
    }

    // file:////server/share/file.png -> \\server\share\file.png
    if (/^\/\/[^/]/.test(normalized)) {
      normalized = `\\\\${normalized.slice(2).replace(/\//g, '\\')}`;
    } else if (/^[a-zA-Z]:\//.test(normalized)) {
      normalized = normalized.replace(/\//g, '\\');
    }
  }

  return normalized;
}

function resolveRetouchImageResize(
  config: any,
  fields: Field[],
  record: BaseRecord
): RetouchImageResize | null {
  if (!config?.isRetouchMode || config.scaleToSource === false) {
    return null;
  }

  const first = getFirstRetouchSourceItem(config, fields, record);
  if (!first || typeof first !== 'object' || !first.cropData) return null;
  const crop = first.cropData;
  const requiredMetrics = [
    crop.imgW,
    crop.imgH,
    crop.naturalW,
    crop.naturalH,
    crop.scale,
    crop.maskW,
    crop.maskH
  ];

  if (!requiredMetrics.every(metric => Number(metric) > 0)) {
    return null;
  }

  const width = Math.max(
    1,
    Math.round(
      (Number(crop.maskW) / Number(crop.scale)) *
      (Number(crop.naturalW) / Number(crop.imgW))
    )
  );
  const height = Math.max(
    1,
    Math.round(
      (Number(crop.maskH) / Number(crop.scale)) *
      (Number(crop.naturalH) / Number(crop.imgH))
    )
  );

  return { width, height };
}

/** Only used when the first retouch source has no crop metadata.
 * Decode the already-prepared first source image; never substitute a second reference. */
async function readRetouchFirstImageAspectRatio(dataUrl?: string): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(
      img.naturalWidth > 0 && img.naturalHeight > 0
        ? nearestImageAspectRatio(img.naturalWidth / img.naturalHeight)
        : null
    );
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function HighlightedText({ text, query }: { text: string; query?: string }) {
  if (!query || !text) return <>{text}</>;
  const lowerText = String(text).toLowerCase();
  const lowerQuery = query.toLowerCase();
  const parts = [];
  let startIndex = 0;
  while (true) {
    const index = lowerText.indexOf(lowerQuery, startIndex);
    if (index === -1) {
      parts.push(<span key={`end-${startIndex}`}>{String(text).substring(startIndex)}</span>);
      break;
    }
    parts.push(<span key={`text-${startIndex}`}>{String(text).substring(startIndex, index)}</span>);
    parts.push(<span key={`match-${index}`} className="bg-blue-200 text-blue-900 rounded-sm px-0.5">{String(text).substring(index, index + query.length)}</span>);
    startIndex = index + query.length;
  }
  return <>{parts}</>;
}

function encodeTSV(val: string): string {
    if (val.includes('\n') || val.includes('\t') || val.includes('"') || val.includes('\r')) {
        return '"' + val.replace(/"/g, '""') + '"';
    }
    return val;
}

function parseTSV(text: string): string[][] {
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentCell = "";
    let inQuotes = false;
    
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (inQuotes) {
            if (char === '"') {
                if (i + 1 < text.length && text[i + 1] === '"') {
                    currentCell += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                currentCell += char;
            }
        } else {
            if (char === '"') {
                inQuotes = true;
            } else if (char === '\t') {
                currentRow.push(currentCell);
                currentCell = "";
            } else if (char === '\n') {
                currentRow.push(currentCell);
                rows.push(currentRow);
                currentRow = [];
                currentCell = "";
            } else if (char === '\r') {
                // ignore
            } else {
                currentCell += char;
            }
        }
    }
    currentRow.push(currentCell);
    if (currentRow.length > 0 || rows.length === 0) {
        rows.push(currentRow);
    }
    
    if (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") {
        rows.pop();
    }
    return rows;
}

type InternalMediaClipboardPayload = {
  groupItems?: any[];
  plainText: string;
  item: any;
  copiedAt: number;
};

let internalMediaClipboardPayload: InternalMediaClipboardPayload | null = null;
const INTERNAL_MEDIA_CLIPBOARD_TYPE = 'web application/x-hongs-media-item';

const clonePersistableMediaItem = (input: any) => {
  const source = typeof input === 'string' ? { url: input } : (input || {});
  const normalizedUrl = normalizeLocalPathForStorage(source.url || source.path || '');
  // A single-media copy drops only image crop; cell copy/cut uses rawRows unchanged.
  const { cropData, layer, ...clean } = stripPreviewOnlyProps({ ...source, url: normalizedUrl });
  try {
    return JSON.parse(JSON.stringify(clean));
  } catch {
    return clean;
  }
};

const copyMediaToClipboardMagic = async (input: any, groupItems?: any[]) => {
  const item = clonePersistableMediaItem(input);
  const plainText = normalizeLocalPathForStorage(item?.url || '');
  if (!plainText) return;

  const payload: InternalMediaClipboardPayload = {
    ...(groupItems ? { groupItems: structuredClone(groupItems.map(stripPreviewOnlyProps)) } : {}),
    plainText,
    item,
    copiedAt: Date.now()
  };
  internalMediaClipboardPayload = payload;

  // External software receives only the path. Inside Hong's AI Table Studio we additionally
  // retain trimData and review metadata, while deliberately excluding image cropData.
  try {
    const ClipboardItemCtor = (window as any).ClipboardItem;
    if (navigator.clipboard?.write && ClipboardItemCtor) {
      const customJson = JSON.stringify(payload);
      const clipboardItem = new ClipboardItemCtor({
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
        [INTERNAL_MEDIA_CLIPBOARD_TYPE]: new Blob([customJson], { type: INTERNAL_MEDIA_CLIPBOARD_TYPE })
      });
      await navigator.clipboard.write([clipboardItem]);
      return;
    }
  } catch {
    // Chromium/Electron versions that do not allow web custom clipboard formats fall back
    // to text/plain + the renderer-local payload above.
  }

  try {
    await navigator.clipboard.writeText(plainText);
  } catch {}
};

const copyImageToClipboardMagic = (path: string) => {
  void copyMediaToClipboardMagic(path);
};

const zoomLevels = [0.125, 0.25, 0.5, 0.707, 1, 1.414, 2, 2.828, 4, 5.656, 8];


const TRIM_PRESET_DURATIONS_MS = [5000, 10000, 15000, 20000] as const;

const formatMediaTime = (ms: number, compact = false) => {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalSeconds = safeMs / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  if (compact && minutes === 0) return `${seconds.toFixed(seconds % 1 === 0 ? 0 : 1)}s`;
  return `${String(minutes).padStart(2, '0')}:${seconds.toFixed(2).padStart(5, '0')}`;
};

const getTrimDurationLabel = (trimData?: MediaTrimData | null) => {
  if (!trimData || !(trimData.endMs > trimData.startMs)) return '';
  const durationMs = trimData.endMs - trimData.startMs;
  const wholeSeconds = durationMs / 1000;
  return `${wholeSeconds.toFixed(Math.abs(wholeSeconds - Math.round(wholeSeconds)) < 0.05 ? 0 : 1)}s`;
};

const isTextEntryTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tagName = el.tagName?.toLowerCase();
  return tagName === 'input' || tagName === 'textarea' || tagName === 'select' || !!el.isContentEditable || !!el.closest?.('[contenteditable="true"]');
};

const ZoomableImage = ({ 
  item, 
  onPrev, 
  onNext, 
  onClose,
  onUpdateItem,
  username,
  layerItems, selectLayer, saveLayers, versionOutput,
  lang = 'zh',
  sourceViewMode,
  itemInstanceKey
}: { 
  versionOutput:()=>{filename:string,folderPath:string}|undefined, layerItems: any[], selectLayer:(i:number)=>void, saveLayers?:(v:any[],i:number)=>void,
  item: any, 
  onPrev: (e: React.MouseEvent) => void, 
  onNext: (e: React.MouseEvent) => void, 
  onClose: () => void,
  onUpdateItem?: (newItem: any) => void,
  username?: string,
  lang?: 'en' | 'zh',
  sourceViewMode?: 'table' | 'gallery',
  itemInstanceKey?: string | number
}) => {
  const layers=useLayerPanel(layerItems,item,selectLayer,saveLayers,refreshLayerGroup,versionOutput);
  const src=layers.image||item.mappedUrl;
  const mediaPath = String(src || '').toLowerCase();
  const isVideo = /\.(mp4|webm|mov|mkv)(\?|$)/.test(mediaPath) || mediaPath.startsWith('data:video');
  const isAudio = /\.(mp3|wav|flac|m4a|aac|ogg|opus)(\?|$)/.test(mediaPath) || mediaPath.startsWith('data:audio');
  const isPdf = /\.pdf(\?|$)/.test(mediaPath) || mediaPath.startsWith('data:application/pdf');
  const refCellsData: any[] = item.refCells || item.refUrls || [];
  // normalize so refCells is always string[][]
  const refCells: string[][] = refCellsData.map(r => Array.isArray(r) ? r : [r]);

  const [activeRefImgIndices, setActiveRefImgIndices] = useState<number[]>(refCells.map(() => 0));
  
  // Use state to track if reference panel should be shown.
  // Defaults to true if launched from gallery (Review Mode), false if from table (Normal Default View).
  const [isRefMode, setIsRefMode] = useState(sourceViewMode === 'gallery');

  const restoreInstanceCrop = sourceViewMode !== 'gallery' || item.layer?.order > 0;
  const initialCrop = restoreInstanceCrop ? item.cropData : null;
  const [scale, setScale] = useState(initialCrop?.scale || 1);
  const [pos, setPos] = useState({ x: initialCrop?.x || 0, y: initialCrop?.y || 0 });
  const [isCropMode, setIsCropMode] = useState(!!initialCrop);
  const [isOutpaintMode, setIsOutpaintMode] = useState(initialCrop?.isOutpaint || false);
  const [cropRatio, setCropRatio] = useState<number>(item.cropData?.ratio || 1);
  
  const [refScales, setRefScales] = useState<number[]>([1, 1]);
  const [refPos, setRefPos] = useState<{x: number, y: number}[]>([{x: 0, y: 0}, {x: 0, y: 0}]);
  const [activeRefIndex, setActiveRefIndex] = useState<number | null>(null);
  
  const [refIsDragging, setRefIsDragging] = useState(false);
  const [refDragStart, setRefDragStart] = useState({ x: 0, y: 0 });

  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [dragInitialMouse, setDragInitialMouse] = useState({ x: 0, y: 0 });
  const [dragIntent, setDragIntent] = useState<'none' | 'vertical' | 'horizontal' | 'free'>('none');
  const [draggedAnnId, setDraggedAnnId] = useState<string | null>(null);
  const [annotationViewState, setAnnotationViewState] = useState<0 | 1 | 2>(2); // 0: hidden, 1: visible, 2: visible with capsules
  
  const [annotations, setAnnotations] = useState<any[]>(item.annotations || []);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);
  const [newComment, setNewComment] = useState("");
  
  const imgRef = useRef<HTMLImageElement>(null);
  const mediaElementRef = useRef<HTMLMediaElement | null>(null);
  const trimTimelineRef = useRef<HTMLDivElement | null>(null);
  const trimDragRef = useRef<{
    pointerId: number;
    kind: 'block' | 'start' | 'end';
    originX: number;
    startMs: number;
    endMs: number;
  } | null>(null);
  // v2.6.1 UX: the white playhead has its own drag gesture so precise seeking
  // never competes with dragging the whole A-B selection block.
  const playheadDragRef = useRef<{
    pointerId: number;
  } | null>(null);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [mediaDurationMs, setMediaDurationMs] = useState(0);
  const [mediaCurrentMs, setMediaCurrentMs] = useState(0);
  const [trimData, setTrimData] = useState<MediaTrimData | null>(() => item.trimData || null);
  const trimDataRef = useRef<MediaTrimData | null>(item.trimData || null);
  const [trimUiMode, setTrimUiMode] = useState<'manual' | 'preset'>(() => item.trimData?.mode === 'preset' ? 'preset' : 'manual');

  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize,setStageSize] = useState({width:window.innerWidth,height:window.innerHeight});
  React.useLayoutEffect(()=>{
    const stage=stageRef.current;
    if(!stage||typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(([{contentRect}])=>setStageSize({width:contentRect.width,height:contentRect.height}));
    observer.observe(stage);
    return ()=>observer.disconnect();
  },[]);
  const cropEdge=item.layer ? Math.max(1,Math.min(845,stageSize.width-layers.space-24,stageSize.height-206)) : 845;
  const restoreSavedCropView = React.useCallback((crop: any, image = imgRef.current) => {
    if (!crop || !image || image.clientWidth <= 0 || image.clientHeight <= 0) return;
    const ratio = crop.unit === 'ratio'
      ? (Number(crop.width) * image.naturalWidth) / (Number(crop.height) * image.naturalHeight)
      : Number(crop.ratio) || 1;
    if (Number.isFinite(ratio) && ratio > 0) setCropRatio(ratio);
    const maskW = ratio <= 1 ? cropEdge * ratio : cropEdge;
    const maskH = ratio > 1 ? cropEdge / ratio : cropEdge;
    const restored = restoreCropViewport(crop, image.clientWidth, image.clientHeight, maskW, maskH);
    setScale(restored.scale);
    setPos({ x: restored.x, y: restored.y });
  }, [cropEdge]);

  useEffect(() => {
    setImageLoaded(false);
    setMediaDurationMs(0);
    setMediaCurrentMs(0);
  }, [src]);

  useEffect(() => {
    if (!isCropMode || isVideo || isAudio || !item.cropData || typeof ResizeObserver === 'undefined') return;
    const image = imgRef.current;
    if (!image) return;
    const observer = new ResizeObserver(() => restoreSavedCropView(item.cropData, image));
    observer.observe(image);
    return () => observer.disconnect();
  }, [src, itemInstanceKey, item.cropData, isVideo, isAudio, isCropMode, restoreSavedCropView]);

  useEffect(() => {
    // v2.6.1 rev5: always rehydrate the exact saved A/B metadata when an existing
    // media instance is opened again. trimData can change while URL/index stay the same
    // (copy/paste, save, reopen), so it must participate in state synchronization.
    const savedTrim = item.trimData;
    const nextTrim = savedTrim && Number(savedTrim.endMs) > Number(savedTrim.startMs)
      ? { ...savedTrim }
      : null;
    trimDataRef.current = nextTrim;
    setTrimData(nextTrim);
    setTrimUiMode(nextTrim?.mode === 'preset' ? 'preset' : 'manual');
  }, [item.url, item.mappedUrl, itemInstanceKey, item.trimData?.startMs, item.trimData?.endMs, item.trimData?.mode, item.trimData?.presetDurationMs]);

  const retainedViewStateRef = useRef<{scale: number, relX: number, relY: number} | null>(null);
  const currentStateRef = useRef({ scale, pos });
  
  useEffect(() => {
     currentStateRef.current = { scale, pos };
  }, [scale, pos]);

  const wrapNavPrev = React.useCallback((e?: any) => {
     if (imgRef.current) {
        retainedViewStateRef.current = { 
           scale: currentStateRef.current.scale,
           relX: currentStateRef.current.pos.x / imgRef.current.clientWidth,
           relY: currentStateRef.current.pos.y / imgRef.current.clientHeight
        };
     }
     onPrev(e);
  }, [onPrev]);

  const wrapNavNext = React.useCallback((e?: any) => {
     if (imgRef.current) {
        retainedViewStateRef.current = { 
           scale: currentStateRef.current.scale,
           relX: currentStateRef.current.pos.x / imgRef.current.clientWidth,
           relY: currentStateRef.current.pos.y / imgRef.current.clientHeight
        };
     }
     onNext(e);
  }, [onNext]);


  const persistTrimData = React.useCallback((nextTrim: MediaTrimData | null) => {
    trimDataRef.current = nextTrim;
    setTrimData(nextTrim);
    if (onUpdateItem) {
      const nextItem = { ...item };
      if (nextTrim) nextItem.trimData = nextTrim;
      else delete nextItem.trimData;
      onUpdateItem(nextItem);
    }
  }, [item, onUpdateItem]);

  const seekMediaToMs = React.useCallback((targetMs: number, keepPlaying = false) => {
    const media = mediaElementRef.current;
    if (!media || !Number.isFinite(targetMs)) return;
    const wasPlaying = !media.paused;
    try {
      const safeTargetMs = Math.max(0, mediaDurationMs > 0 ? Math.min(mediaDurationMs, targetMs) : targetMs);
      // Use currentTime instead of fastSeek: fastSeek may snap to a keyframe and is not
      // suitable for choosing the exact visual frame used for A/B.
      media.currentTime = safeTargetMs / 1000;
      setMediaCurrentMs(safeTargetMs);
      if (keepPlaying || wasPlaying) media.play().catch(() => {});
    } catch {}
  }, [mediaDurationMs]);

  const toggleMediaPlayback = React.useCallback(() => {
    const media = mediaElementRef.current;
    if (!media) return;
    if (!media.paused) {
      media.pause();
      return;
    }

    const activeTrim = trimDataRef.current;
    if (activeTrim) {
      const currentMs = Math.round((media.currentTime || 0) * 1000);
      if (currentMs < activeTrim.startMs || currentMs >= activeTrim.endMs - 35) {
        try { media.currentTime = activeTrim.startMs / 1000; } catch {}
        setMediaCurrentMs(activeTrim.startMs);
      }
    }
    media.play().catch(() => {});
  }, []);

  const buildPresetTrim = React.useCallback((durationMs: number, anchorMs?: number): MediaTrimData | null => {
    if (!(mediaDurationMs > 0) || durationMs <= 0 || durationMs > mediaDurationMs + 1) return null;
    const currentMediaMs = mediaElementRef.current ? mediaElementRef.current.currentTime * 1000 : mediaCurrentMs;
    const requestedStart = Math.max(0, Number(anchorMs ?? currentMediaMs) || 0);
    let startMs = Math.min(requestedStart, Math.max(0, mediaDurationMs - durationMs));
    let endMs = startMs + durationMs;
    if (endMs > mediaDurationMs) {
      endMs = mediaDurationMs;
      startMs = Math.max(0, endMs - durationMs);
    }
    return {
      startMs: Math.round(startMs),
      endMs: Math.round(endMs),
      mode: 'preset',
      presetDurationMs: durationMs
    };
  }, [mediaDurationMs, mediaCurrentMs]);

  const selectTrimPreset = React.useCallback((durationMs: number) => {
    const nextTrim = buildPresetTrim(durationMs);
    if (!nextTrim) return;
    setTrimUiMode('preset');
    persistTrimData(nextTrim);
    seekMediaToMs(nextTrim.startMs, true);
  }, [buildPresetTrim, persistTrimData, seekMediaToMs]);

  const setTrimPointA = React.useCallback(() => {
    if (!(mediaDurationMs > 0)) return;
    const media = mediaElementRef.current;
    const currentMs = Math.max(0, Math.min(mediaDurationMs, Math.round((media?.currentTime || 0) * 1000)));
    const wasPlaying = !!media && !media.paused;
    const currentTrim = trimDataRef.current;

    if (trimUiMode === 'preset' && currentTrim?.presetDurationMs) {
      const nextPreset = buildPresetTrim(currentTrim.presetDurationMs, currentMs);
      if (nextPreset) {
        persistTrimData(nextPreset);
        seekMediaToMs(nextPreset.startMs, wasPlaying);
      }
      return;
    }

    // Existing valid A/B is authoritative: changing A must never silently rewrite B.
    // This matters when reopening an already-trimmed clip: the media element may briefly
    // report a stale/end playhead while restoring, but the saved B still has to survive.
    // Only a clip with no valid saved B falls back to the media end.
    const hasSavedRange = !!currentTrim && Number(currentTrim.endMs) > Number(currentTrim.startMs);
    const endMs = hasSavedRange
      ? Math.max(1, Math.min(Number(currentTrim!.endMs), mediaDurationMs))
      : mediaDurationMs;
    const startMs = Math.max(0, Math.min(currentMs, Math.max(0, endMs - 1)));
    const nextTrim: MediaTrimData = { startMs, endMs, mode: 'manual' };
    setTrimUiMode('manual');
    persistTrimData(nextTrim);
    if (wasPlaying) seekMediaToMs(startMs, true);
  }, [mediaDurationMs, trimUiMode, buildPresetTrim, persistTrimData, seekMediaToMs]);

  const setTrimPointB = React.useCallback(() => {
    if (!(mediaDurationMs > 0)) return;
    const media = mediaElementRef.current;
    const currentMs = Math.max(0, Math.min(mediaDurationMs, Math.round((media?.currentTime || 0) * 1000)));
    const wasPlaying = !!media && !media.paused;
    const currentTrim = trimDataRef.current;
    let startMs = currentTrim?.startMs ?? 0;
    let endMs = currentMs;

    // Foolproof rule: B before A resets A to media start instead of creating an invalid interval.
    if (!(endMs > startMs)) startMs = 0;
    if (!(endMs > startMs)) endMs = Math.min(mediaDurationMs, Math.max(1, currentMs));
    if (!(endMs > startMs)) return;

    const nextTrim: MediaTrimData = { startMs, endMs, mode: 'manual' };
    setTrimUiMode('manual');
    persistTrimData(nextTrim);
    if (wasPlaying) seekMediaToMs(startMs, true);
  }, [mediaDurationMs, persistTrimData, seekMediaToMs]);

  const clearTrimData = React.useCallback(() => {
    persistTrimData(null);
    setTrimUiMode('manual');
  }, [persistTrimData]);

  const handleMediaLoadedMetadata = React.useCallback((media: HTMLMediaElement) => {
    mediaElementRef.current = media;
    const durationMs = Number.isFinite(media.duration) ? Math.max(0, Math.round(media.duration * 1000)) : 0;
    setMediaDurationMs(durationMs);
    setImageLoaded(true);

    const currentTrim = trimDataRef.current;
    if (currentTrim && durationMs > 0) {
      const startMs = Math.max(0, Math.min(durationMs, Number(currentTrim.startMs) || 0));
      let endMs = Math.max(0, Math.min(durationMs, Number(currentTrim.endMs) || durationMs));
      if (!(endMs > startMs)) endMs = durationMs;
      const normalized: MediaTrimData = {
        ...currentTrim,
        startMs,
        endMs,
      };
      trimDataRef.current = normalized;
      setTrimData(normalized);
      setTrimUiMode(normalized.mode === 'preset' ? 'preset' : 'manual');
      // Reopening a saved clip must start from its saved A, rather than any playhead
      // position cached by the browser/media element from a previous preview session.
      try {
        media.pause();
        media.currentTime = startMs / 1000;
      } catch {}
      setMediaCurrentMs(startMs);
    } else {
      setMediaCurrentMs(Math.round((media.currentTime || 0) * 1000));
    }
  }, []);

  const handleMediaTimeUpdate = React.useCallback((media: HTMLMediaElement) => {
    const currentMs = Math.max(0, Math.round((media.currentTime || 0) * 1000));
    setMediaCurrentMs(currentMs);
    const activeTrim = trimDataRef.current;
    if (!activeTrim || media.paused) return;
    if (currentMs >= activeTrim.endMs - 35) {
      try {
        media.currentTime = activeTrim.startMs / 1000;
        media.play().catch(() => {});
      } catch {}
    }
  }, []);

  const beginTrimDrag = React.useCallback((kind: 'block' | 'start' | 'end', e: React.PointerEvent) => {
    const activeTrim = trimDataRef.current;
    if (!activeTrim || !(mediaDurationMs > 0) || !trimTimelineRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    trimDragRef.current = {
      pointerId: e.pointerId,
      kind,
      originX: e.clientX,
      startMs: activeTrim.startMs,
      endMs: activeTrim.endMs,
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }, [mediaDurationMs]);

  const moveTrimDrag = React.useCallback((e: React.PointerEvent) => {
    const drag = trimDragRef.current;
    const track = trimTimelineRef.current;
    if (!drag || !track || drag.pointerId !== e.pointerId || !(mediaDurationMs > 0)) return;
    e.preventDefault();
    e.stopPropagation();
    const width = Math.max(1, track.getBoundingClientRect().width);
    const deltaMs = ((e.clientX - drag.originX) / width) * mediaDurationMs;
    const minimumSpanMs = 50;
    let startMs = drag.startMs;
    let endMs = drag.endMs;

    if (drag.kind === 'block') {
      const spanMs = Math.max(minimumSpanMs, drag.endMs - drag.startMs);
      startMs = Math.max(0, Math.min(mediaDurationMs - spanMs, drag.startMs + deltaMs));
      endMs = startMs + spanMs;
    } else if (drag.kind === 'start') {
      startMs = Math.max(0, Math.min(drag.endMs - minimumSpanMs, drag.startMs + deltaMs));
    } else {
      endMs = Math.min(mediaDurationMs, Math.max(drag.startMs + minimumSpanMs, drag.endMs + deltaMs));
    }

    const current = trimDataRef.current;
    const nextTrim: MediaTrimData = {
      ...(current || { mode: 'manual' as const }),
      startMs: Math.round(startMs),
      endMs: Math.round(endMs),
      mode: current?.mode === 'preset' && drag.kind === 'block' ? 'preset' : 'manual',
      ...(current?.mode === 'preset' && drag.kind === 'block' && current.presetDurationMs
        ? { presetDurationMs: current.presetDurationMs }
        : {})
    };
    trimDataRef.current = nextTrim;
    setTrimData(nextTrim);
    if (drag.kind === 'block') seekMediaToMs(nextTrim.startMs, false);
  }, [mediaDurationMs, seekMediaToMs]);

  const endTrimDrag = React.useCallback((e: React.PointerEvent) => {
    const drag = trimDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    trimDragRef.current = null;
    const nextTrim = trimDataRef.current;
    if (nextTrim) {
      if (drag.kind !== 'block') {
        nextTrim.mode = 'manual';
        delete nextTrim.presetDurationMs;
        trimDataRef.current = { ...nextTrim };
        setTrimUiMode('manual');
        setTrimData({ ...nextTrim });
      }
      persistTrimData({ ...trimDataRef.current! });
      seekMediaToMs(trimDataRef.current!.startMs, true);
    }
  }, [persistTrimData, seekMediaToMs]);

  const seekPlayheadFromClientX = React.useCallback((clientX: number) => {
    const track = trimTimelineRef.current;
    const media = mediaElementRef.current;
    if (!track || !media || !(mediaDurationMs > 0)) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const targetMs = Math.round(ratio * mediaDurationMs);
    try { media.currentTime = targetMs / 1000; } catch {}
    setMediaCurrentMs(targetMs);
  }, [mediaDurationMs]);

  const beginPlayheadDrag = React.useCallback((e: React.PointerEvent) => {
    if (!(mediaDurationMs > 0) || !mediaElementRef.current || !trimTimelineRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    // Scrubbing is an editing action: pause and stay paused after release so A/B can
    // be set on the chosen frame without the playhead moving away.
    mediaElementRef.current.pause();
    playheadDragRef.current = { pointerId: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    seekPlayheadFromClientX(e.clientX);
  }, [mediaDurationMs, seekPlayheadFromClientX]);

  const movePlayheadDrag = React.useCallback((e: React.PointerEvent) => {
    const drag = playheadDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    seekPlayheadFromClientX(e.clientX);
  }, [seekPlayheadFromClientX]);

  const endPlayheadDrag = React.useCallback((e: React.PointerEvent) => {
    const drag = playheadDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    seekPlayheadFromClientX(e.clientX);
    playheadDragRef.current = null;
  }, [seekPlayheadFromClientX]);

  useEffect(() => {
     const handleKeyDown = (e: KeyboardEvent) => {
         if (isTextEntryTarget(e.target) || isTextEntryTarget(document.activeElement)) return;
         if (layers.stepLayer && (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
             !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.defaultPrevented) {
             e.preventDefault();
             layers.stepLayer(e.key === 'ArrowUp' ? -1 : 1);
         } else if (e.key === 'ArrowLeft') { e.preventDefault(); wrapNavPrev(e); }
         else if (e.key === 'ArrowRight') { e.preventDefault(); wrapNavNext(e); }
         else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
     };
     window.addEventListener('keydown', handleKeyDown);
     return () => window.removeEventListener('keydown', handleKeyDown);
  }, [wrapNavPrev, wrapNavNext, onClose, layers.stepLayer]);

  useEffect(() => {
    if (imageLoaded && retainedViewStateRef.current && !item.cropData && !item.layer) {
       if (imgRef.current) {
          setScale(retainedViewStateRef.current.scale);
          setPos({
             x: retainedViewStateRef.current.relX * imgRef.current.clientWidth,
             y: retainedViewStateRef.current.relY * imgRef.current.clientHeight
          });
       }
    }
  }, [imageLoaded, item.url, item.mappedUrl, item.cropData]);

  useEffect(() => {
    const handleGlobalWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.zoom-scroll-area')) {
        e.preventDefault();
      }
    };
    window.addEventListener('wheel', handleGlobalWheel, { passive: false });
    return () => window.removeEventListener('wheel', handleGlobalWheel);
  }, []);

  useEffect(() => {
    setAnnotations(item.annotations || []);
  }, [item.annotations]);

  useEffect(() => {
    setActiveAnnotationId(null);
    if (restoreInstanceCrop && item.cropData) {
        restoreSavedCropView(item.cropData);
        if (item.cropData.ratio) setCropRatio(item.cropData.ratio);
        setIsCropMode(true);
        setIsOutpaintMode(item.cropData.isOutpaint || false);
    } else {
        setIsCropMode(false);
        setIsOutpaintMode(false);
        if (sourceViewMode === 'gallery' || item.layer) {
            retainedViewStateRef.current=null;
            setScale(1);
            setPos({ x: 0, y: 0 });
        }
    }
  }, [item.url, item.mappedUrl, itemInstanceKey, sourceViewMode, restoreInstanceCrop, restoreSavedCropView]);

  const applyOutpaintTopStrategy = (ratio: number) => {
    if (!imgRef.current) return;
    const img = imgRef.current;
    const unscaledW = (img.getBoundingClientRect().width || 1) / scale;
    const unscaledH = (img.getBoundingClientRect().height || 1) / scale;
    const maskW = ratio <= 1 ? cropEdge * ratio : cropEdge;
    const maskH = ratio > 1 ? cropEdge / ratio : cropEdge;

    const minScale = Math.min(maskW / unscaledW, maskH / unscaledH);
    const scaledW = unscaledW * minScale;
    const scaledH = unscaledH * minScale;
    
    setScale(minScale);
    
    // Check which way we are expanding
    if (Math.abs(scaledW - maskW) < 1) {
       // Expanding vertically (height is smaller than mask)
       // Snap to TOP
       setPos({ x: 0, y: (scaledH - maskH) / 2 });
    } else {
       // Expanding horizontally (width is smaller than mask)
       // Snap to LEFT
       setPos({ x: (scaledW - maskW) / 2, y: 0 });
    }
  };

  const handleCropRatioChange = (ratio: number) => {
      setCropRatio(ratio);
      if (isOutpaintMode) {
          applyOutpaintTopStrategy(ratio);
      }
  };

  const handleOutpaintToggle = (checked: boolean) => {
      setIsOutpaintMode(checked);
      if (checked) {
          applyOutpaintTopStrategy(cropRatio);
      }
  };

  useEffect(() => {
    if (isCropMode && !isOutpaintMode && imgRef.current && imageLoaded) {
        const img = imgRef.current;
        const unscaledW = (img.getBoundingClientRect().width || 1) / scale;
        const unscaledH = (img.getBoundingClientRect().height || 1) / scale;
        const maskW = cropRatio <= 1 ? cropEdge * cropRatio : cropEdge;
        const maskH = cropRatio > 1 ? cropEdge / cropRatio : cropEdge;
        const minScale = Math.max(maskW / unscaledW, maskH / unscaledH);
        
        let newScale = scale;
        if (newScale < minScale) {
            newScale = minScale;
            setScale(newScale);
        }
        
        const scaledW = unscaledW * newScale;
        const scaledH = unscaledH * newScale;
        const maxPosX = Math.max(0, (scaledW - maskW) / 2);
        const maxPosY = Math.max(0, (scaledH - maskH) / 2);
        
        setPos(prev => ({
            x: Math.max(-maxPosX, Math.min(maxPosX, prev.x)),
            y: Math.max(-maxPosY, Math.min(maxPosY, prev.y))
        }));
    }
  }, [cropRatio, isOutpaintMode, isCropMode]);

  const saveAnnotations = (newAnnotations: any[]) => {
    setAnnotations(newAnnotations);
    if (onUpdateItem) {
       onUpdateItem({ ...item, annotations: newAnnotations });
    }
  };

  const updateRating = (rating: number) => {
    if (onUpdateItem) {
       onUpdateItem({ ...item, rating });
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTextEntryTarget(e.target) || isTextEntryTarget(document.activeElement)) return;
      if (['0','1','2','3','4','5'].includes(e.key)) {
         updateRating(parseInt(e.key, 10));
         return;
      }
      if ((isVideo || isAudio) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const key = e.key.toLowerCase();
        if (e.code === 'Space' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          toggleMediaPlayback();
        } else if (key === 'a') {
          e.preventDefault();
          setTrimPointA();
        } else if (key === 'b') {
          e.preventDefault();
          setTrimPointB();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [item, onUpdateItem, isVideo, isAudio, setTrimPointA, setTrimPointB, toggleMediaPlayback]);

  const handleImageClick = (e: React.MouseEvent) => {
    if (isDragging) return;
    if (!username || !username.trim()) {
      alert("Please set your Username in Settings first to add annotations.");
      return;
    }
    
    if (!imgRef.current) return;
    const rect = imgRef.current.getBoundingClientRect();
    
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    
    const newId = Math.random().toString(36).substr(2, 9);
    const newAnnotation = {
       id: newId,
       x, 
       y,
       status: 'pending',
       threads: []
    };
    
    saveAnnotations([...annotations, newAnnotation]);
    setActiveAnnotationId(newId);
  };

  const addThread = (annId: string, content: string, newStatus?: string) => {
    if (!username || !username.trim()) return;
    if (!content.trim() && !newStatus) return;
    
    const updated = annotations.map(a => {
       if (a.id === annId) {
          const threads = [...a.threads];
          if (content.trim()) {
            threads.push({
               id: Math.random().toString(36).substr(2, 9),
               user: username.trim(),
               timestamp: Date.now(),
               content: content.trim()
            });
          }
          return { ...a, threads, status: newStatus || a.status };
       }
       return a;
    });
    saveAnnotations(updated);
  };

  const trimStartPct = trimData && mediaDurationMs > 0 ? Math.max(0, Math.min(100, (trimData.startMs / mediaDurationMs) * 100)) : 0;
  const trimEndPct = trimData && mediaDurationMs > 0 ? Math.max(trimStartPct, Math.min(100, (trimData.endMs / mediaDurationMs) * 100)) : 100;
  const trimWidthPct = Math.max(0, trimEndPct - trimStartPct);
  const playheadPct = mediaDurationMs > 0 ? Math.max(0, Math.min(100, (mediaCurrentMs / mediaDurationMs) * 100)) : 0;

  const handleTimelineSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!(mediaDurationMs > 0) || !trimTimelineRef.current) return;
    if ((e.target as HTMLElement).closest('[data-trim-selection="true"]')) return;
    const rect = trimTimelineRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    seekMediaToMs(ratio * mediaDurationMs, false);
  };

  return createPortal(
    <div 
      className="fixed inset-0 flex bg-black/95 outline-none"
      style={{ zIndex: 2147483647 }}
      onClick={(e) => {
         if ((e.target as HTMLElement).closest('.annotation-popup')) return;
         if ((e.target as HTMLElement).closest('.annotation-marker')) return;
         if (e.target === e.currentTarget) onClose();
      }}
    >
      {isRefMode && refCells.length > 0 && (
         <div className="flex-1 max-w-[35%] border-r border-gray-700 flex flex-col relative bg-black/50 overflow-hidden">
            {refCells.map((rCellUrls, i) => {
                const rUrl = rCellUrls[activeRefImgIndices[i] || 0];
                return (
                 <div 
                     key={i} 
                     className={`flex-1 w-full flex items-center justify-center relative overflow-hidden cursor-move zoom-scroll-area ${i > 0 ? 'border-t border-gray-700' : ''}`}
                     onWheel={(e) => {
                         const s = refScales[i] || 1;
                         let newScale = s;
                         if (e.deltaY > 0) {
                            newScale = [...zoomLevels].reverse().find(l => l < s - 0.01) || zoomLevels[0];
                         } else if (e.deltaY < 0) {
                            newScale = zoomLevels.find(l => l > s + 0.01) || zoomLevels[zoomLevels.length - 1];
                         }
                         if (newScale !== s) {
                           const rect = e.currentTarget.getBoundingClientRect();
                           const mouseX = e.clientX - rect.left - rect.width / 2;
                           const mouseY = e.clientY - rect.top - rect.height / 2;
                           setRefPos(prevPos => {
                             const newPos = [...prevPos];
                             newPos[i] = {
                               x: mouseX - (mouseX - (prevPos[i]?.x || 0)) * (newScale / s),
                               y: mouseY - (mouseY - (prevPos[i]?.y || 0)) * (newScale / s)
                             };
                             return newPos;
                           });
                           setRefScales(prevScales => {
                              const newScales = [...prevScales];
                              newScales[i] = newScale;
                              return newScales;
                           });
                         }
                     }}
                     onMouseDown={(e) => {
                         setRefIsDragging(true);
                         setActiveRefIndex(i);
                         setRefDragStart({ x: e.clientX - refPos[i].x, y: e.clientY - refPos[i].y });
                         e.stopPropagation();
                     }}
                     onMouseMove={(e) => {
                         if (refIsDragging && activeRefIndex === i) {
                             const newPos = [...refPos];
                             newPos[i] = { ...refPos[i], x: e.clientX - refDragStart.x, y: e.clientY - refDragStart.y };
                             setRefPos(newPos);
                         }
                     }}
                     onMouseUp={() => setRefIsDragging(false)}
                     onMouseLeave={() => setRefIsDragging(false)}
                 >
                     <img 
                         src={rUrl} 
                         className="object-contain max-w-[90%] max-h-[90%] pointer-events-none" 
                         draggable={false}
                         style={{ transform: `translate(${refPos[i].x}px, ${refPos[i].y}px) scale(${refScales[i]})`, transition: refIsDragging && activeRefIndex === i ? 'none' : 'transform 0.1s' }}
                     />
                     {rCellUrls.length > 1 && (
                         <div className="absolute left-3 bottom-3 flex items-center gap-2 z-10 px-2 py-1 bg-black/50 text-white rounded opacity-80 hover:opacity-100 backdrop-blur-sm shadow-sm overflow-hidden text-xs" onMouseDown={e => e.stopPropagation()}>
                             <button
                                 className="shrink-0 p-1 hover:bg-white/20 rounded disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-white"
                                 disabled={(activeRefImgIndices[i] || 0) === 0}
                                 onClick={(e) => {
                                     e.stopPropagation();
                                     setActiveRefImgIndices(prev => {
                                         const next = [...prev];
                                         next[i] = Math.max(0, (next[i] || 0) - 1);
                                         return next;
                                     });
                                     setRefPos(prev => { const next = [...prev]; next[i] = {x: 0, y: 0}; return next; });
                                     setRefScales(prev => { const next = [...prev]; next[i] = 1; return next; });
                                 }}
                             >
                                 <ChevronLeft className="w-4 h-4" />
                             </button>
                             <span className="font-mono tabular-nums tracking-wider px-1">
                                 {`${(activeRefImgIndices[i] || 0) + 1}/${rCellUrls.length}`}
                             </span>
                             <button
                                 className="shrink-0 p-1 hover:bg-white/20 rounded disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-white"
                                 disabled={(activeRefImgIndices[i] || 0) === rCellUrls.length - 1}
                                 onClick={(e) => {
                                     e.stopPropagation();
                                     setActiveRefImgIndices(prev => {
                                         const next = [...prev];
                                         next[i] = Math.min(rCellUrls.length - 1, (next[i] || 0) + 1);
                                         return next;
                                     });
                                     setRefPos(prev => { const next = [...prev]; next[i] = {x: 0, y: 0}; return next; });
                                     setRefScales(prev => { const next = [...prev]; next[i] = 1; return next; });
                                 }}
                             >
                                 <ChevronRight className="w-4 h-4" />
                             </button>
                         </div>
                     )}
                 </div>
             )})}
          </div>
       )}
      
      <div 
        ref={stageRef} className="flex-1 relative flex items-center justify-center overflow-hidden zoom-scroll-area"
        style={{containerType:'inline-size'}}
        onWheel={(e) => {
          const s = scale;
          let newScale = s;
          
          if (isOutpaintMode || isCropMode) {
             const step = 0.05;
             if (e.deltaY > 0) newScale = Math.max(0.1, s - step);
             else if (e.deltaY < 0) newScale = Math.min(10, s + step);
          } else {
             if (e.deltaY > 0) {
                newScale = [...zoomLevels].reverse().find(l => l < s - 0.01) || zoomLevels[0];
             } else if (e.deltaY < 0) {
                newScale = zoomLevels.find(l => l > s + 0.01) || zoomLevels[zoomLevels.length - 1];
             }
          }
          
          if (newScale !== s) {
            const rect = e.currentTarget.getBoundingClientRect();
            const mouseX = e.clientX - rect.left - (rect.width - layers.space) / 2;
            const mouseY = e.clientY - rect.top - rect.height / 2;
            
            if (isCropMode && !isOutpaintMode && imgRef.current && imageLoaded) {
                const imgRect = imgRef.current.getBoundingClientRect();
                const unscaledW = imgRect.width / s;
                const unscaledH = imgRect.height / s;
                const maskW = cropRatio <= 1 ? cropEdge * cropRatio : cropEdge;
                const maskH = cropRatio > 1 ? cropEdge / cropRatio : cropEdge;
                const minScale = Math.max(maskW / unscaledW, maskH / unscaledH);
                if (newScale < minScale) {
                   newScale = minScale;
                }
            }

            setPos(prev => {
              let newX = mouseX - (mouseX - prev.x) * (newScale / s);
              let newY = mouseY - (mouseY - prev.y) * (newScale / s);
              
              if (isCropMode && imgRef.current && imageLoaded) {
                  const imgRect = imgRef.current.getBoundingClientRect();
                  const unscaledW = imgRect.width / s;
                  const unscaledH = imgRect.height / s;
                  const scaledW = unscaledW * newScale;
                  const scaledH = unscaledH * newScale;
                  const maskW = cropRatio <= 1 ? cropEdge * cropRatio : cropEdge;
                  const maskH = cropRatio > 1 ? cropEdge / cropRatio : cropEdge;
                  
                  if (!isOutpaintMode) {
                      const maxPosX = Math.max(0, (scaledW - maskW) / 2);
                      const maxPosY = Math.max(0, (scaledH - maskH) / 2);
                      newX = Math.max(-maxPosX, Math.min(maxPosX, newX));
                      newY = Math.max(-maxPosY, Math.min(maxPosY, newY));
                  } else {
                      const limitX = Math.abs(scaledW - maskW) / 2;
                      const limitY = Math.abs(scaledH - maskH) / 2;
                      newX = Math.max(-limitX, Math.min(limitX, newX));
                      newY = Math.max(-limitY, Math.min(limitY, newY));
                  }
              }
              return { x: newX, y: newY };
            });
            setScale(newScale);
          }
        }}
        onClick={(e) => {
           if ((e.target as HTMLElement).closest('.annotation-popup')) return;
           if ((e.target as HTMLElement).closest('.annotation-marker')) return;
           if (e.target === e.currentTarget && !isCropMode) onClose();
        }}
      >
        {isCropMode && (
         <div style={{right:layers.space}} className="absolute inset-0 pointer-events-none flex items-center justify-center z-40 overflow-hidden">
            <div 
               className="border border-white border-dashed relative pointer-events-none" 
               style={{ 
                  width: cropRatio <= 1 ? cropEdge * cropRatio : cropEdge, 
                  height: cropRatio > 1 ? cropEdge / cropRatio : cropEdge, 
                  boxShadow: '0 0 0 9999px rgba(0,0,0,0.6)' 
               }}
            >
               <div style={item.layer?{maxWidth:Math.max(1,stageSize.width-layers.space-16),overflowX:'auto',justifyContent:'flex-start',whiteSpace:'nowrap'}:undefined} className="absolute -top-12 left-1/2 -translate-x-1/2 flex justify-center gap-2 pointer-events-auto w-max text-sm">
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(1); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${cropRatio === 1 ? 'border border-blue-500' : ''}`}>1:1</button>
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(2/3); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${Math.abs(cropRatio - 2/3) < 0.01 ? 'border border-blue-500' : ''}`}>2:3</button>
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(3/2); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${Math.abs(cropRatio - 3/2) < 0.01 ? 'border border-blue-500' : ''}`}>3:2</button>
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(3/4); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${cropRatio === 0.75 ? 'border border-blue-500' : ''}`}>3:4</button>
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(4/3); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${Math.abs(cropRatio - 4/3) < 0.01 ? 'border border-blue-500' : ''}`}>4:3</button>
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(9/16); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${cropRatio === 9/16 ? 'border border-blue-500' : ''}`}>9:16</button>
                  <button onClick={(e) => { e.stopPropagation(); handleCropRatioChange(16/9); }} className={`px-3 py-1 rounded bg-black/50 text-white/80 ${Math.abs(cropRatio - 16/9) < 0.01 ? 'border border-blue-500' : ''}`}>16:9</button>
                  <label className="flex items-center gap-1.5 ml-1 px-3 py-1 rounded bg-black/50 text-white/80 cursor-pointer">
                      <input type="checkbox" checked={isOutpaintMode} onChange={(e) => handleOutpaintToggle(e.target.checked)} />
                      {lang === 'en' ? 'Outpaint' : '扩图'}
                  </label>
                  {item.cropData && (
                     <button onClick={(e) => { 
                        e.stopPropagation(); 
                        onUpdateItem?.({ ...item, cropData: null });
                        setIsCropMode(false);
                        setScale(1);
                        setPos({x: 0, y: 0});
                     }} className="ml-1 px-3 py-1 rounded bg-red-600/80 text-white hover:bg-red-500">{lang === 'en' ? 'Delete Crop' : '删除裁切'}</button>
                  )}
                  <button onClick={(e) => { 
                     e.stopPropagation(); 
                     const rect = imgRef.current?.getBoundingClientRect();
                     const naturalW = imgRef.current?.naturalWidth || 1;
                     const naturalH = imgRef.current?.naturalHeight || 1;
                     const unscaledW = (rect?.width || 1) / scale;
                     const unscaledH = (rect?.height || 1) / scale;
                     const maskW = cropRatio <= 1 ? cropEdge * cropRatio : cropEdge;
                     const maskH = cropRatio > 1 ? cropEdge / cropRatio : cropEdge;
                     onUpdateItem?.({ ...item, cropData: { 
                        scale, x: pos.x, y: pos.y, ratio: cropRatio, 
                        imgW: unscaledW, imgH: unscaledH, 
                        naturalW, naturalH, maskW, maskH, isOutpaint: isOutpaintMode
                     } });
                     setIsCropMode(false);
                  }} className="ml-2 px-3 py-1 rounded bg-blue-600 text-white hover:bg-blue-500">{lang === 'en' ? 'Save Crop' : '保存取景'}</button>
               </div>
            </div>
         </div>
        )}
        {layers.panel}
        <div className="absolute top-4 right-4 flex items-center gap-4 z-50">
         {layers.button}
         {annotations.length > 0 && (
           <div className="relative group/clear-ann">
             <button title="Clear Reviews" className="text-white/70 hover:text-white p-2 bg-black/50 rounded-full transition-colors flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
             </button>
             <div className="absolute top-full right-0 pt-2 opacity-0 group-hover/clear-ann:opacity-100 pointer-events-none group-hover/clear-ann:pointer-events-auto transition-opacity min-w-[200px]">
               <div className="bg-white rounded shadow-lg overflow-hidden flex flex-col py-1">
                 <button 
                   className="px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left"
                   onClick={(e) => { e.stopPropagation(); saveAnnotations(annotations.filter(a => a.status !== 'approved')); }}
                 >
                    {lang === 'en' ? 'Clear Approved' : '清除已通过'}
                 </button>
                 <button 
                   className="px-4 py-2 text-sm text-red-600 hover:bg-red-50 text-left border-t border-gray-100"
                   onClick={(e) => { e.stopPropagation(); saveAnnotations([]); }}
                 >
                    {lang === 'en' ? 'Clear All Reviews' : '清除所有批注'}
                 </button>
               </div>
             </div>
           </div>
         )}
         <button onClick={(e) => { e.stopPropagation(); setAnnotationViewState(prev => (prev + 1) % 3 as any); }} title={lang === 'en' ? "Toggle Annotations View" : "切换批注视图"} className={`p-2 rounded-full transition-colors flex items-center justify-center relative ${annotationViewState > 0 ? 'bg-blue-600 text-white' : 'bg-black/50 text-white/70 hover:text-white'}`}>
            {annotationViewState === 2 ? <MessageSquareText className="w-5 h-5" /> : <MessageSquare className="w-5 h-5" />}
            {annotationViewState === 0 && <span className="absolute rotate-45 w-6 h-[2px] bg-red-400"></span>}
         </button>
         {refCells.length > 0 && (
            <button 
               onClick={(e) => { e.stopPropagation(); setIsRefMode(prev => !prev); }} 
               title={lang === 'en' ? "Toggle Reference Preview" : "切换参考图大屏模式"} 
               className={`p-2 rounded-full transition-colors flex items-center justify-center ${isRefMode ? 'bg-blue-600 text-white' : 'bg-black/50 text-white/70 hover:text-white'}`}
            >
               <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="3" x2="9" y2="21"></line></svg>
            </button>
         )}
         <button onClick={(e) => { 
            e.stopPropagation(); 
            if (!imgRef.current) return;
            const img = imgRef.current;
            const currentRatio = img.naturalWidth / img.width;
            if (Math.abs(scale - 1) < 0.1) {
               setScale(currentRatio);
               setRefScales([currentRatio, currentRatio]);
            } else {
               setScale(1); 
               setPos({x: 0, y: 0}); 
               setRefScales([1, 1]); 
               setRefPos([{x: 0, y: 0}, {x: 0, y: 0}]);
            }
         }} title="Toggle Zoom (Fit / Actual Size)" className="text-white/70 hover:text-white p-2 bg-black/50 rounded-full transition-colors flex items-center justify-center">
            {imgRef.current && Math.abs(scale - 1) < 0.1 ? (
               <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
            ) : (
               <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>
            )}
         </button>
         <button onClick={(e) => { e.stopPropagation();
           if (!isCropMode && item.cropData) {
             if (item.cropData.ratio) setCropRatio(item.cropData.ratio);
             setIsOutpaintMode(item.cropData.isOutpaint || false);
             restoreSavedCropView(item.cropData);
           } else if (isCropMode && sourceViewMode === 'gallery') {
             setScale(1);
             setPos({ x: 0, y: 0 });
             setIsOutpaintMode(false);
           }
           setIsCropMode(prev => !prev); }} title={lang === 'en' ? "Crop Mode" : "局部修图模式"} className={`p-2 rounded-full transition-colors flex items-center justify-center relative ${isCropMode ? 'bg-blue-600 text-white' : 'bg-black/50 text-white/70 hover:text-white'}`}>
             <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2v14a2 2 0 0 0 2 2h14"></path><path d="M18 22V8a2 2 0 0 0-2-2H2"></path></svg>
         </button>
         <button onClick={(e) => { e.stopPropagation(); void copyMediaToClipboardMagic(item); }} title="Copy Image" className="text-white/70 hover:text-white p-2 bg-black/50 rounded-full transition-colors">
            <Copy className="w-5 h-5" />
         </button>
         <button onClick={(e) => { e.stopPropagation(); onClose(); }} title="Close" className="text-white/70 hover:text-white p-2 bg-black/50 rounded-full transition-colors">
            <X className="w-6 h-6" />
         </button>
      </div>

      <button onClick={wrapNavPrev} className="absolute left-8 top-1/2 -translate-y-1/2 text-white/50 hover:text-white z-10 p-4">
         <ChevronLeft className="w-12 h-12" />
      </button>

      <div 
        className="relative flex items-center justify-center cursor-move"
        style={{ transform: `translate(${pos.x-layers.space/2}px, ${pos.y}px) scale(${scale})`, transition: isDragging || draggedAnnId ? 'none' : 'transform 0.1s' }}
        onMouseDown={e => { 
           if ((e.target as HTMLElement).closest('.annotation-popup') || (e.target as HTMLElement).closest('.annotation-marker')) return;
           setIsDragging(true);
            setDragStart({ x: e.clientX - pos.x, y: e.clientY - pos.y });
            setDragInitialMouse({ x: e.clientX, y: e.clientY });
            setDragIntent('none'); 
           e.stopPropagation(); 
        }}
        onMouseMove={e => { 
           if (draggedAnnId && imgRef.current) {
              const rect = imgRef.current.getBoundingClientRect();
              const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
              const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
              setAnnotations(annotations.map(a => a.id === draggedAnnId ? { ...a, x, y } : a));
           } else if (isDragging) { 
              let newX = e.clientX - dragStart.x;
              let newY = e.clientY - dragStart.y;
              if (isCropMode && imgRef.current && imageLoaded) {
                 const rect = imgRef.current.getBoundingClientRect();
                 const unscaledW = rect.width / scale;
                 const unscaledH = rect.height / scale;
                 const scaledW = unscaledW * scale;
                 const scaledH = unscaledH * scale;
                 const maskW = cropRatio <= 1 ? cropEdge * cropRatio : cropEdge;
                 const maskH = cropRatio > 1 ? cropEdge / cropRatio : cropEdge;
                 
                 if (!isOutpaintMode) {
                     const maxPosX = Math.max(0, (scaledW - maskW) / 2);
                     const maxPosY = Math.max(0, (scaledH - maskH) / 2);
                     newX = Math.max(-maxPosX, Math.min(maxPosX, newX));
                     newY = Math.max(-maxPosY, Math.min(maxPosY, newY));
                 } else {
                     const deltaMouseX = e.clientX - dragInitialMouse.x;
                     const deltaMouseY = e.clientY - dragInitialMouse.y;
                     let currentIntent = dragIntent;
                     
                     if (currentIntent === 'none') {
                         if (Math.abs(deltaMouseX) > 10 || Math.abs(deltaMouseY) > 10) {
                             if (Math.abs(deltaMouseX) > Math.abs(deltaMouseY) * 1.5) {
                                 currentIntent = 'horizontal';
                             } else if (Math.abs(deltaMouseY) > Math.abs(deltaMouseX) * 1.5) {
                                 currentIntent = 'vertical';
                             } else {
                                 currentIntent = 'free';
                             }
                             setDragIntent(currentIntent as any);
                         }
                     }
                     
                     if (currentIntent === 'vertical') {
                         newX = pos.x; // freeze horizontal position
                     } else if (currentIntent === 'horizontal') {
                         newY = pos.y; // freeze vertical position
                     } else if (currentIntent === 'none') {
                         newX = pos.x; // freeze both until intent determined
                         newY = pos.y;
                     }
                     
                     // Keep bounded within the mask even while outpainting!
                     const limitX = Math.abs(scaledW - maskW) / 2;
                     const limitY = Math.abs(scaledH - maskH) / 2;
                     newX = Math.max(-limitX, Math.min(limitX, newX));
                     newY = Math.max(-limitY, Math.min(limitY, newY));
                 }
              }
              setPos({ x: newX, y: newY }); 
           } 
        }}
        onMouseUp={() => {
           if (draggedAnnId) {
             saveAnnotations(annotations);
             setDraggedAnnId(null);
           }
           setIsDragging(false);
        }}
        onMouseLeave={() => {
           if (draggedAnnId) {
             saveAnnotations(annotations);
             setDraggedAnnId(null);
           }
           setIsDragging(false);
        }}
      >
        {isAudio ? (
           <div className="w-[min(680px,90vw)] rounded-xl bg-gray-950 border border-white/10 shadow-2xl p-8 flex flex-col items-center gap-5 pointer-events-auto">
             <div className="w-24 h-24 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shadow-lg">
               <Music2 className="w-12 h-12 text-white" />
             </div>
             <div className="text-white text-sm max-w-full truncate px-4" title={item.name || item.url || src}>
               {item.name || String(item.url || src).split('/').pop()?.split('\\').pop() || '音频附件'}
             </div>
             <audio
               ref={(el) => { mediaElementRef.current = el; }}
               src={src}
               className="w-full"
               controls
               autoPlay
               preload="metadata"
               onLoadedMetadata={(e) => handleMediaLoadedMetadata(e.currentTarget)}
               onTimeUpdate={(e) => handleMediaTimeUpdate(e.currentTarget)}
               onSeeked={(e) => setMediaCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
             />
           </div>
        ) : isVideo ? (
           <video 
             ref={(el) => {
               mediaElementRef.current = el;
               (imgRef as React.MutableRefObject<any>).current = el;
             }}
             src={src} 
             className="max-w-[90vw] max-h-[78vh] object-contain pointer-events-auto bg-black rounded" 
             controls
             autoPlay
             preload="metadata"
             onLoadedMetadata={(e) => handleMediaLoadedMetadata(e.currentTarget)}
             onTimeUpdate={(e) => handleMediaTimeUpdate(e.currentTarget)}
             onSeeked={(e) => setMediaCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
             onDoubleClick={(e) => {
                e.stopPropagation();
                handleImageClick(e);
             }} 
           />
        ) : isPdf ? (
           <iframe
             src={src}
             title={item.name || item.url || 'PDF preview'}
             className="w-[min(1100px,92vw)] h-[min(820px,88vh)] bg-white rounded pointer-events-auto"
           />
        ) : (
           <img 
             ref={imgRef}
             src={src} 
             style={layers.space?{maxWidth:'calc(100cqw - '+layers.space+'px)'}:undefined} className="max-w-[90vw] max-h-[90vh] object-contain pointer-events-auto" 
             draggable={false} 
             onLoad={(event) => {
               setImageLoaded(true);
               if (isCropMode) restoreSavedCropView(item.cropData, event.currentTarget);
             }}
             onDoubleClick={(e) => {
                e.stopPropagation();
                handleImageClick(e);
             }} 
           />
        )}
        
        {/* Render annotations */}
        {annotationViewState > 0 && annotations.map(ann => {
           let indicatorColor = 'bg-red-500';
           if (ann.status === 'resolved') indicatorColor = 'bg-yellow-500';
           else if (ann.status === 'approved') indicatorColor = 'bg-green-500';
           
           const firstUser = ann.threads[0]?.user || '?';
           const lastThread = ann.threads[ann.threads.length - 1];
           const snippet = lastThread ? (lastThread.content.length > 10 ? lastThread.content.substring(0, 10) + '...' : lastThread.content) : '';
           const lastUser = lastThread?.user || '?';
           const lastUserInitial = lastUser.charAt(0).toUpperCase();

           return (
             <div 
               key={ann.id} 
               className="absolute annotation-marker"
               style={{ left: `${ann.x}%`, top: `${ann.y}%`, transform: `translate(-50%, -50%) scale(${1/scale})`, zIndex: activeAnnotationId === ann.id ? 51 : 50 }}
               onClick={(e) => { e.stopPropagation(); setActiveAnnotationId(ann.id); }}
               onMouseDown={(e) => { e.stopPropagation(); setDraggedAnnId(ann.id); }}
               onContextMenu={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  saveAnnotations(annotations.filter(a => a.id !== ann.id));
               }}
             >
                <div className={`relative cursor-pointer group flex items-center gap-1.5 transition-all outline-none ${annotationViewState === 2 && snippet ? 'bg-black/60 shadow-lg border border-white/20 rounded-full pr-3 pl-1 py-1 backdrop-blur-md' : ''}`}>
                   <div 
                     className="w-8 h-8 rounded-full flex shrink-0 items-center justify-center text-white text-xs font-bold shadow-lg border-2 border-white transition-transform group-hover:scale-110"
                     style={{ backgroundColor: firstUser === '?' ? '#9CA3AF' : getStringColor(firstUser) }}
                   >
                     {firstUser.charAt(0).toUpperCase()}
                   </div>
                   {annotationViewState === 2 && snippet && (
                     <span className="text-xs text-white whitespace-nowrap font-medium pointer-events-none">{snippet}</span>
                   )}
                   <div className={`absolute -top-1.5 -right-1.5 min-w-[14px] h-[14px] rounded-full border border-white ${indicatorColor} flex items-center justify-center`}>
                     <span className="text-[9px] text-white font-bold leading-none select-none px-[2px]">{lastUserInitial}</span>
                   </div>
                </div>
                
                {activeAnnotationId === ann.id && (
                   <div 
                     className="annotation-popup absolute top-full left-1/2 -translate-x-1/2 mt-3 w-72 bg-white rounded-lg shadow-xl border border-gray-200 p-3 z-50 flex flex-col gap-3 cursor-auto"
                     onClick={e => e.stopPropagation()}
                     onMouseDown={e => e.stopPropagation()}
                   >
                      <div className="flex justify-between items-center border-b pb-2">
                         <div className="flex gap-2">
                            <select 
                              className={`text-xs border border-gray-200 rounded px-1 py-0.5 outline-none font-medium ${ann.status === 'pending' ? 'text-red-500' : (ann.status === 'resolved' ? 'text-yellow-600' : 'text-green-600')}`}
                              value={ann.status}
                              onChange={e => addThread(ann.id, "", e.target.value)}
                            >
                               <option value="pending">🔴 {lang === 'en' ? 'Pending' : '待处理'}</option>
                               <option value="resolved">🟡 {lang === 'en' ? 'Resolved' : '已处理'}</option>
                               <option value="approved">🟢 {lang === 'en' ? 'Approved' : '审核通过'}</option>
                            </select>
                         </div>
                         <button onClick={() => setActiveAnnotationId(null)} className="text-gray-400 hover:text-gray-600">
                           <X className="w-4 h-4" />
                         </button>
                      </div>
                      
                      <div className="flex flex-col gap-3 max-h-48 overflow-y-auto pr-1">
                         {ann.threads.length === 0 && <div className="text-gray-400 text-xs italic text-center py-2">{lang === 'en' ? 'No comments yet' : '暂无评论'}</div>}
                         {ann.threads.map((t: any) => (
                            <div key={t.id} className="flex gap-2">
                               <div 
                                 className="w-6 h-6 rounded-full flex shrink-0 items-center justify-center text-white text-[10px] font-bold"
                                 style={{ backgroundColor: t.user === '?' ? '#9CA3AF' : getStringColor(t.user) }}
                               >
                                 {t.user.charAt(0).toUpperCase()}
                               </div>
                               <div className="flex flex-col">
                                  <div className="flex items-baseline gap-2">
                                     <span className="text-xs font-semibold text-gray-700">{t.user}</span>
                                     <span className="text-[10px] text-gray-400">{new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                  </div>
                                  <p className="text-sm text-gray-800 break-words whitespace-pre-wrap leading-tight mt-0.5">{t.content}</p>
                               </div>
                            </div>
                         ))}
                      </div>
                      
                      <div className="flex gap-2 mt-1">
                         <input 
                           type="text" 
                           placeholder={lang === 'en' ? "Reply..." : "回复..."}
                           className="flex-1 border border-gray-300 rounded px-2 py-1.5 text-sm outline-none focus:border-blue-500"
                           value={newComment}
                           onChange={e => setNewComment(e.target.value)}
                           onKeyDown={e => {
                              if (e.key === 'Enter' && newComment.trim()) {
                                 addThread(ann.id, newComment);
                                 setNewComment("");
                              }
                           }}
                         />
                         <button 
                           className="bg-blue-600 text-white rounded px-2.5 hover:bg-blue-700 flex items-center justify-center"
                           onClick={() => {
                              if (newComment.trim()) {
                                 addThread(ann.id, newComment);
                                 setNewComment("");
                              }
                           }}
                         >
                           <Send className="w-3.5 h-3.5" />
                         </button>
                      </div>
                   </div>
                )}
             </div>
           );
        })}
      </div>

      <button onClick={wrapNavNext} style={layers.space?{right:layers.space}:undefined} className="absolute right-8 top-1/2 -translate-y-1/2 text-white/50 hover:text-white z-10 p-4">
         <ChevronRight className="w-12 h-12" />
      </button>

      {(isVideo || isAudio) && mediaDurationMs > 0 && (
        <div
          className="absolute bottom-20 left-1/2 -translate-x-1/2 z-[60] w-[min(760px,calc(100vw-180px))] rounded-xl border border-white/10 bg-black/65 px-4 py-3 text-white shadow-2xl backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="mb-2 flex items-center justify-between gap-3 text-[11px] text-white/65">
            <div className="flex items-center gap-2">
              <span className="font-medium text-white/80">{lang === 'en' ? 'Reference clip' : '参考片段'}</span>
              {trimData ? (
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-white/80">
                  A {formatMediaTime(trimData.startMs)} · B {formatMediaTime(trimData.endMs)} · ↻ {getTrimDurationLabel(trimData)}
                </span>
              ) : (
                <span>{lang === 'en' ? 'Full media · press A/B or choose a preset' : '完整媒体 · 可按 A/B 或选择快捷时长'}</span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden md:inline text-white/35">{lang === 'en' ? 'Space play/pause · drag white playhead to scrub' : 'Space 播放/暂停 · 拖白色播放头精确定位'}</span>
              <span className="font-mono text-white/45">{formatMediaTime(mediaCurrentMs)} / {formatMediaTime(mediaDurationMs)}</span>
            </div>
          </div>

          <div
            ref={trimTimelineRef}
            className="relative h-8 cursor-pointer select-none rounded-md bg-white/10"
            onClick={handleTimelineSeek}
          >
            {trimData && (
              <div
                data-trim-selection="true"
                className="absolute top-1 bottom-1 cursor-grab active:cursor-grabbing rounded border border-blue-300/70 bg-blue-400/35 shadow-[0_0_0_1px_rgba(255,255,255,0.08)_inset]"
                style={{ left: `${trimStartPct}%`, width: `${Math.max(trimWidthPct, 0.5)}%` }}
                onPointerDown={(e) => beginTrimDrag('block', e)}
                onPointerMove={moveTrimDrag}
                onPointerUp={endTrimDrag}
                onPointerCancel={endTrimDrag}
                title={lang === 'en' ? 'Drag the selected clip' : '拖动整个参考片段'}
              >
                <>
                  <div
                    data-trim-handle="start"
                    className="absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-ew-resize rounded bg-white/80 shadow"
                    onPointerDown={(e) => beginTrimDrag('start', e)}
                    onPointerMove={moveTrimDrag}
                    onPointerUp={endTrimDrag}
                    onPointerCancel={endTrimDrag}
                    title="A"
                  />
                  <div
                    data-trim-handle="end"
                    className="absolute inset-y-0 right-0 z-20 w-2 translate-x-1/2 cursor-ew-resize rounded bg-white/80 shadow"
                    onPointerDown={(e) => beginTrimDrag('end', e)}
                    onPointerMove={moveTrimDrag}
                    onPointerUp={endTrimDrag}
                    onPointerCancel={endTrimDrag}
                    title="B"
                  />
                </>
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden whitespace-nowrap text-[10px] font-semibold text-white/90">
                  ↻ {getTrimDurationLabel(trimData)}
                </div>
              </div>
            )}
            <div
              data-trim-playhead="true"
              className="absolute top-0 bottom-0 z-30 w-3 -translate-x-1/2 cursor-ew-resize touch-none select-none"
              style={{ left: `${playheadPct}%` }}
              onPointerDown={beginPlayheadDrag}
              onPointerMove={movePlayheadDrag}
              onPointerUp={endPlayheadDrag}
              onPointerCancel={endPlayheadDrag}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
              title={lang === 'en' ? 'Drag playhead for precise frame positioning' : '拖动白色播放头精确定位当前帧'}
            >
              <div className="pointer-events-none absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-white/90 shadow-[0_0_4px_rgba(255,255,255,0.9)]" />
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {TRIM_PRESET_DURATIONS_MS.map(durationMs => {
                const disabled = durationMs > mediaDurationMs;
                const active = trimData?.mode === 'preset' && trimData.presetDurationMs === durationMs;
                return (
                  <button
                    key={durationMs}
                    disabled={disabled}
                    onClick={() => selectTrimPreset(durationMs)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${active ? 'bg-blue-500 text-white' : 'bg-white/10 text-white/75 hover:bg-white/15'} disabled:cursor-not-allowed disabled:opacity-25`}
                    title={disabled ? (lang === 'en' ? 'Media is shorter than this preset' : '媒体长度不足') : ''}
                  >
                    {durationMs / 1000}s
                  </button>
                );
              })}
              <button
                onClick={() => {
                  setTrimUiMode('manual');
                  // Switching a preset clip to custom keeps the exact saved A/B; only the
                  // editing mode changes. This also makes subsequent handle edits explicit.
                  const currentTrim = trimDataRef.current;
                  if (currentTrim?.mode === 'preset') {
                    const nextTrim: MediaTrimData = {
                      startMs: currentTrim.startMs,
                      endMs: currentTrim.endMs,
                      mode: 'manual'
                    };
                    persistTrimData(nextTrim);
                  }
                }}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${trimUiMode === 'manual' && trimData?.mode !== 'preset' ? 'bg-white/20 text-white' : 'bg-white/10 text-white/70 hover:bg-white/15'}`}
              >
                {lang === 'en' ? 'A-B custom' : 'A-B 自定义'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button onClick={setTrimPointA} className="rounded bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/15" title={lang === 'en' ? 'Set A at current playhead (shortcut A)' : '当前播放头设为 A（快捷键 A）'}>
                A
              </button>
              <button onClick={setTrimPointB} className="rounded bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/15" title={lang === 'en' ? 'Set B at current playhead (shortcut B)' : '当前播放头设为 B（快捷键 B）'}>
                B
              </button>
              {trimData && (
                <button onClick={clearTrimData} className="rounded px-2 py-1 text-[11px] text-white/45 hover:bg-white/10 hover:text-white/75">
                  {lang === 'en' ? 'Clear' : '清除'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Stars UI */}
      <div className={`absolute ${isVideo || isAudio ? 'bottom-5' : 'bottom-8'} left-1/2 -translate-x-1/2 flex items-center gap-1.5 z-50 bg-black/40 px-4 py-2 rounded-full backdrop-blur-md border border-white/10`}>
        {[1, 2, 3, 4, 5].map(v => (
          <button 
            key={v}
            onClick={(e) => { e.stopPropagation(); updateRating(v === item.rating ? 0 : v); }}
            className={`transition-colors p-1 group/star ${item.rating >= v ? 'text-yellow-400' : 'text-gray-500 hover:text-gray-300'}`}
          >
            <Star className={`w-5 h-5 ${item.rating >= v ? 'fill-yellow-400' : 'group-hover/star:fill-gray-300'}`} />
          </button>
        ))}
        {item.rating > 0 && <span className="ml-2 text-white/70 font-mono text-lg font-medium">{item.rating}</span>}
      </div>
      
      </div>
    </div>,
    document.body
  );
};


export const fullImageBlobCache = new Map<string, string>();
export const thumbnailCache = new Map<string, string>();
const thumbnailRevisions = new Map<string, number>();

// Concurrency queue for generating canvas thumbnails to prevent memory spikes
const thumbnailQueue: Array<() => Promise<void>> = [];
let activeThumbnails = 0;
const MAX_CONCURRENT_THUMBNAILS = 5;

async function processThumbnailQueue() {
  if (activeThumbnails >= MAX_CONCURRENT_THUMBNAILS || thumbnailQueue.length === 0) return;
  activeThumbnails++;
  const task = thumbnailQueue.shift()!;
  try {
    await task();
  } finally {
    activeThumbnails--;
    processThumbnailQueue();
  }
}

async function getOrGenerateThumbnail(pathStr: string, file?: File, wanted = () => true): Promise<string> {
  if (thumbnailCache.has(pathStr)) return thumbnailCache.get(pathStr)!;
  const revision = thumbnailRevisions.get(pathStr) || 0;
  const cacheThumbnail = (value: string) => {
    if ((thumbnailRevisions.get(pathStr) || 0) === revision) thumbnailCache.set(pathStr, value);
  };

  const sourcePath = normalizeLocalPathForStorage(pathStr);
  const w = window as any;
  const isElectronPath = sourcePath.startsWith('/') || sourcePath.match(/^[a-zA-Z]:[\\/]/) || sourcePath.startsWith('\\\\');

  if (isElectronPath && w.electronAPI && w.electronAPI.getThumbnail) {
    try {
      const dataUrl = await requestSystemThumbnail(sourcePath, { ...SYSTEM_THUMBNAIL_SIZE }, w.electronAPI.getThumbnail, wanted);
      if (dataUrl) {
        cacheThumbnail(dataUrl);
        return dataUrl;
      }
    } catch (e) {}
    // Avoid a NAS original-file download when native image thumbnails fail.
    if (!/\.(mp4|webm|mov|mkv)(\?|$)/i.test(sourcePath)) return '';
  }

  if (!wanted()) return '';

  const isVideo = sourcePath.toLowerCase().match(/\.(mp4|webm|mov|mkv)(\?|$)/) || file?.type.startsWith('video/');
  const isAudio = sourcePath.toLowerCase().match(/\.(mp3|wav|flac|m4a|aac|ogg|opus)(\?|$)/) || file?.type.startsWith('audio/');
  if (isAudio) return '';

  if (!isVideo) {
      let resultUrl = sourcePath;
      if (file) {
          resultUrl = URL.createObjectURL(file);
      } else if (fullImageBlobCache.has(pathStr)) {
          resultUrl = fullImageBlobCache.get(pathStr)!;
      } else if (isElectronPath) {
          resultUrl = `file://${sourcePath.replace(/\\/g, '/')}`;
      }
      cacheThumbnail(resultUrl);
      return resultUrl;
  }

  return new Promise((resolve) => {
    thumbnailQueue.push(async () => {
      if (thumbnailCache.has(pathStr)) {
         resolve(thumbnailCache.get(pathStr)!);
         return;
      }
      
      const media = document.createElement('video');
      media.crossOrigin = 'anonymous';
      media.preload = 'metadata';
      media.muted = true;
      
      let urlToLoad = '';
      let objectUrl = '';

      if (file) {
        objectUrl = URL.createObjectURL(file);
        urlToLoad = objectUrl;
      } else if (fullImageBlobCache.has(pathStr)) {
        urlToLoad = fullImageBlobCache.get(pathStr)!;
      } else if (isElectronPath) {
        urlToLoad = `file://${sourcePath.replace(/\\/g, '/')}`;
      } else {
        urlToLoad = sourcePath;
      }

      await new Promise<void>((mediaResolve) => {
        const handleLoad = () => {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          media.currentTime = 1; // Seek to 1s
        };

        const processAndExtract = () => {
          const MAX_DIM = 256;
          let w = media.videoWidth;
          let h = media.videoHeight;
          
          if (!w || !h) {
            resolve(urlToLoad);
            mediaResolve();
            return;
          }

          const canvas = document.createElement('canvas');
          let vw = w, vh = h;
          if (vw > vh) {
            vh *= MAX_DIM / vw;
            vw = MAX_DIM;
          } else {
            vw *= MAX_DIM / vh;
            vh = MAX_DIM;
          }
          canvas.width = vw;
          canvas.height = vh;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(media, 0, 0, vw, vh);
            
            // draw play button overlay
            ctx.fillStyle = 'rgba(0,0,0,0.5)';
            ctx.beginPath();
            ctx.arc(vw/2, vh/2, 20, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.moveTo(vw/2 - 6, vh/2 - 8);
            ctx.lineTo(vw/2 + 10, vh/2);
            ctx.lineTo(vw/2 - 6, vh/2 + 8);
            ctx.fill();
            
            try {
              const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
              cacheThumbnail(dataUrl);
              resolve(dataUrl);
            } catch (e) {
              resolve(urlToLoad);
            }
          } else {
            resolve(urlToLoad);
          }
          mediaResolve();
        };

        media.onloadeddata = handleLoad;
        media.onseeked = processAndExtract;

        media.onerror = () => {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          resolve(urlToLoad);
          mediaResolve();
        };

        media.src = urlToLoad;
      });
    });
    processThumbnailQueue();
  });
}

const thumbnailObservers = new Map<Element, (visible: boolean) => void>();
let globalThumbnailObserver: IntersectionObserver | null = null;
function getGlobalThumbnailObserver() {
  if (!globalThumbnailObserver) {
    globalThumbnailObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        thumbnailObservers.get(entry.target)?.(entry.isIntersecting);
      });
    }, { rootMargin: '120px', threshold: 0.01 });
  }
  return globalThumbnailObserver;
}

async function refreshLayerGroup(list:any[]){
  const excluded=list.slice(1).filter(i=>!participates(i)).length;
  const summary=excluded?'合成 '+(list.length-1-excluded)+' 层，跳过 '+excluded+' 层':'按当前顺序和裁切重新合成全部图层';
  if(!confirm(summary+'？将覆盖 '+list[0].url+'，其他引用此文件的单元格也会更新。'))throw Error('已取消合成');
  await runLayers('refresh',list);
  for(const i of list){thumbnailCache.delete(i.url);fullImageBlobCache.delete(i.url)}
  await refreshVisibleGridThumbnails(document.body,new Set(list.map(i=>i.url)));
}
window.addEventListener('layers-refreshed', (event:any)=>{
  thumbnailCache.delete(event.detail);
  fullImageBlobCache.delete(event.detail);
  void refreshVisibleGridThumbnails(document.body,new Set([event.detail]));
});

export async function refreshVisibleGridThumbnails(root: HTMLElement, only?:Set<string>) {
  const elements = Array.from(root.querySelectorAll('[data-table-thumbnail]'))
    .filter(element => (!only||only.has(element.getAttribute('data-table-thumbnail')!)) && isThumbnailVisible(element, root));
  const thumbnailPaths = elements
    .filter(element => element.getAttribute('data-professional-file') !== 'true')
    .map(element => element.getAttribute('data-table-thumbnail')!)
    .filter(path => !!reviewLocalPath(path));
  const professionalPaths = elements
    .filter(element => element.getAttribute('data-professional-file') === 'true')
    .map(element => element.getAttribute('data-table-thumbnail')!)
    .filter(path => !!reviewLocalPath(path));
  const thumbnailResult = await refreshReviewImages(thumbnailPaths, async path => {
    const thumbnail = await loadFreshReviewThumbnail(path, (window as any).electronAPI?.getThumbnail);
    thumbnailRevisions.set(path, (thumbnailRevisions.get(path) || 0) + 1);
    thumbnailCache.set(path, thumbnail);
    const oldBlob = fullImageBlobCache.get(path);
    fullImageBlobCache.delete(path);
    if (oldBlob?.startsWith('blob:')) URL.revokeObjectURL(oldBlob);
    elements.filter(element => element.isConnected && element.getAttribute('data-table-thumbnail') === path)
      .forEach(element => element.dispatchEvent(new CustomEvent('table-thumbnail-refreshed', { detail: thumbnail })));
  });
  const fileStatusResult = await refreshReviewImages(professionalPaths, async path => {
    const localPath = reviewLocalPath(path);
    const getLocalFileStatus = (window as any).electronAPI?.getLocalFileStatus;
    if (!localPath || !getLocalFileStatus) throw new Error('Local file status requires Electron');
    const status = await getLocalFileStatus(localPath);
    if (status?.exists !== true && status?.exists !== false) throw new Error('Local file status unavailable');
    elements.filter(element => element.isConnected && element.getAttribute('data-table-thumbnail') === path)
      .forEach(element => element.dispatchEvent(new CustomEvent('table-professional-file-status-refreshed', { detail: status })));
  });
  return {
    succeeded: thumbnailResult.succeeded + fileStatusResult.succeeded,
    failures: [...thumbnailResult.failures, ...fileStatusResult.failures],
    thumbnailSucceeded: thumbnailResult.succeeded,
    fileStatusChecked: fileStatusResult.succeeded
  };
}

type ProfessionalFileIconVariant = 'compact' | 'regular' | 'large' | 'review';

const ThumbnailImage = ({ path, alt, className, title, onClick, refreshKey = 0, badgePosition = 'bottom-right', fileIconVariant = 'compact' }: { path: string, alt: string, className: string, title?: string, onClick?: (e: React.MouseEvent) => void, refreshKey?: number, badgePosition?: 'bottom-right' | 'top-left', fileIconVariant?: ProfessionalFileIconVariant }) => {
  const [src, setSrc] = useState<string>(thumbnailCache.get(path) || '');
  const [failed, setFailed] = useState(false);
  const [professionalFileMissing, setProfessionalFileMissing] = useState(false);
  const imgRef = useRef<HTMLImageElement | HTMLSpanElement>(null);
  const mediaInfo = getMediaFileInfo(path);
  const usesFileTypeIcon = ['psd', 'psb', 'ai', 'pdf', 'svg'].includes(mediaInfo.extension);

  useEffect(() => {
    let active = true;
    setProfessionalFileMissing(false);
    if (!usesFileTypeIcon) return () => { active = false; };
    const localPath = reviewLocalPath(path);
    const getLocalFileStatus = (window as any).electronAPI?.getLocalFileStatus;
    if (!localPath || !getLocalFileStatus) return () => { active = false; };
    Promise.resolve(getLocalFileStatus(localPath)).then((status: any) => {
      if (active) setProfessionalFileMissing(status?.exists === false);
    }).catch(() => {});
    return () => { active = false; };
  }, [path, refreshKey, usesFileTypeIcon]);

  useEffect(() => {
    const element = imgRef.current;
    const refreshed = (event: Event) => { setSrc((event as CustomEvent<string>).detail); setFailed(false); };
    const fileStatusRefreshed = (event: Event) => setProfessionalFileMissing((event as CustomEvent<any>).detail?.exists === false);
    element?.addEventListener('table-thumbnail-refreshed', refreshed);
    element?.addEventListener('table-professional-file-status-refreshed', fileStatusRefreshed);
    return () => {
      element?.removeEventListener('table-thumbnail-refreshed', refreshed);
      element?.removeEventListener('table-professional-file-status-refreshed', fileStatusRefreshed);
    };
  }, [path]);

  useEffect(() => {
    let isMounted = true;
    setFailed(false);
    
    // Empty job placeholders are not image requests and must never retry.
    if (typeof path !== 'string' || !path.trim()) { setSrc(''); setFailed(true); return; }
    if (usesFileTypeIcon) { setSrc(''); setFailed(false); return; }

    // Check cache for this specific path first
    const cached = thumbnailCache.get(path);
    if (cached) {
        setSrc(cached);
        return;
    } else {
        setSrc(''); // Reset when path changes and it's not cached yet, instead of keeping old image
    }

    const observer = getGlobalThumbnailObserver();
    const element = imgRef.current;
    let visible = false;
    let loading = false;
    let finished = false;
    const load = () => {
      if (!isMounted || !visible || loading || finished) return;
      loading = true;
      let startedWhileVisible = false;
      const wanted = () => {
        const wantedNow = isMounted && visible;
        if (wantedNow) startedWhileVisible = true;
        return wantedNow;
      };
      getOrGenerateThumbnail(path, undefined, wanted).then(fetched => {
        if (!isMounted) return;
        if (thumbnailCache.get(path) || fetched) { setSrc(thumbnailCache.get(path) || fetched); setFailed(false); }
        else if (startedWhileVisible) setFailed(true);
        finished = !!fetched || startedWhileVisible;
      }).catch(() => { finished = true; if (isMounted && !thumbnailCache.get(path)) setFailed(true); }).finally(() => {
        loading = false;
        if (!finished && isMounted && visible) load();
      });
    };
    
    if (element) {
        thumbnailObservers.set(element, nextVisible => { visible = nextVisible; load(); });
        observer.observe(element);
    }
    
    return () => { 
      isMounted = false; 
      if (element) {
         thumbnailObservers.delete(element);
         observer.unobserve(element);
      }
    };
  }, [path, refreshKey, usesFileTypeIcon]);

  const isAudio = /\.(mp3|wav|flac|m4a|aac|ogg|opus)(\?|$)/.test(path.toLowerCase()) || path.toLowerCase().startsWith('data:audio');
  if (isAudio) {
    return (
      <span
        data-table-thumbnail={path}
        ref={imgRef as React.RefObject<HTMLSpanElement>}
        className={cn('relative block shrink-0 overflow-hidden', className)}
        title={title || alt}
        onClick={onClick}
      >
        {src ? (
          <img src={src} alt={alt} className="absolute inset-0 w-full h-full object-cover" loading="lazy" decoding="async" />
        ) : (
          <span className="absolute inset-0 bg-gradient-to-br from-slate-800 to-indigo-900" />
        )}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 rounded">
          <Music2 className="w-1/2 h-1/2 text-white/75 drop-shadow-md" />
        </span>
      </span>
    );
  }

  if (usesFileTypeIcon) {
    const iconSize = fileIconVariant === 'large' || fileIconVariant === 'review' ? 96 : 32;
    const iconClass = {
      compact: 'h-7 w-7 max-h-[72%] max-w-[72%]',
      regular: 'h-9 w-9 max-h-[78%] max-w-[78%]',
      large: 'h-[72%] w-[72%] max-h-20 max-w-20',
      review: 'h-28 w-28 max-h-[65%] max-w-[65%]'
    }[fileIconVariant];
    return (
      <span
        data-table-thumbnail={path}
        data-professional-file="true"
        ref={imgRef as React.RefObject<HTMLSpanElement>}
        className={cn('relative block shrink-0 overflow-hidden bg-gray-50', className)}
        title={professionalFileMissing ? `${title || path}（文件不存在）` : (title || path)}
        onClick={onClick}
      >
        <span className="absolute inset-0 flex items-center justify-center">
          <span className={cn('relative block', iconClass)}>
            <img
              src={`./filetype-icons/${mediaInfo.extension}-${iconSize}.svg`}
              alt={`${mediaInfo.badge} file`}
              className={cn('absolute inset-0 h-full w-full object-contain transition-opacity', professionalFileMissing && 'grayscale opacity-50')}
              draggable={false}
            />
            {professionalFileMissing && (
              <svg viewBox="0 0 64 64" className="pointer-events-none absolute inset-0 h-full w-full" aria-label="文件不存在">
                <path d="M34 6 29 22l6 7-7 9 5 7-9 14h6l8-14-5-7 7-9-6-7 5-16Z" fill="#f9fafb" />
                <path d="M34 6 29 22l6 7-7 9 5 7-9 14" fill="none" stroke="#e5e7eb" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M39 6 34 22l6 7-7 9 5 7-8 14" fill="none" stroke="#e5e7eb" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        </span>
      </span>
    );
  }

  if (mediaInfo.extension === 'gif') {
    return (
      <span
        data-table-thumbnail={path}
        ref={imgRef as React.RefObject<HTMLSpanElement>}
        className={cn('relative block shrink-0 overflow-hidden', className)}
        title={title || path}
        onClick={onClick}
      >
        {src && !failed ? <img src={src} alt={alt} className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" /> : <span className="absolute inset-0 bg-gray-100" />}
        <span className={cn(
          'pointer-events-none absolute z-20 rounded-[3px] px-1 py-[1px] text-[8px] font-semibold leading-none text-white/90 shadow-sm backdrop-blur-sm',
          'bg-black/55',
          badgePosition === 'top-left' ? 'left-1 top-1' : 'bottom-0.5 right-0.5'
        )}>GIF</span>
      </span>
    );
  }

  // An undecodable inline image restores Chromium's native broken-image + alt display,
  // without retrying the full NAS original when the system thumbnail is unavailable.
  return <img data-table-thumbnail={path} ref={imgRef as React.RefObject<HTMLImageElement>} src={failed ? 'data:image/png;base64,AA==' : (src || 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')} alt={alt} className={className} title={title || path} onClick={onClick} loading="lazy" decoding="async" />;
};

async function openMediaInConfiguredApp(path: string): Promise<boolean> {
  const localPath = reviewLocalPath(path);
  const api = (window as any).electronAPI;
  if (!localPath || !api) return false;
  const mediaInfo = getMediaFileInfo(path);
  const applicationPath = mediaInfo.appKind === 'vector'
    ? localStorage.getItem('bitable_vector_app_path')
    : localStorage.getItem('bitable_ps_path');
  if (api.openInExternalApp && (await api.openInExternalApp(localPath, applicationPath)) !== false) return true;
  if (mediaInfo.appKind === 'photoshop' && api.openInPhotoshop) return (await api.openInPhotoshop(localPath, applicationPath)) !== false;
  return false;
}

function toLocalPreviewUrl(value: string): string {
  if (!reviewLocalPath(value) || /^(?:file|local-img):\/\//i.test(value)) return value;
  const normalized = value.replace(/\\/g, '/');
  if (/^[a-z]:\//i.test(normalized)) return `file:///${normalized}`;
  if (normalized.startsWith('//')) return `file:${normalized}`;
  return `file://${normalized}`;
}

type LocateCellRequest = {
  requestId: number;
  tableId: string;
  recordId: string;
  fieldId: string;
};

type LocateCellResult = {
  status: 'success' | 'hidden' | 'not-found';
};

interface GridProps {
  tableId: string;
  locateCellRequest?: LocateCellRequest | null;
  onLocateCellResult?: (result: LocateCellResult) => void;
  viewMode?: 'grid' | 'gallery';
  data: GridData;
  allRecords?: any[];
  searchQuery?: string;
  searchMatches?: { recordId: string, fieldId: string }[];
  activeSearchMatch?: { recordId: string, fieldId: string, recordIndex: number, fieldIndex: number } | null;
  onUpdateGlobalAttachment?: (url: string, updatedProps: any) => void;
  onUpdateRecord: (recordId: string, fieldId: string, value: any) => void;
  onUpdateRecordsBatch?: (updates: { recordId: string, fieldId: string, value: any }[]) => void;
  onPasteRecordsBatch?: (updates: { recordId: string, fieldId: string, value: any }[], newRecords: any[]) => void;
  onDeleteRecords?: (recordIds: string[]) => void;
  onAddRecord: () => void;
  onInsertRecords?: (anchorId: string, side: 'above' | 'below', count: number) => void;
  onAddField: () => void;
  onInsertField?: (index: number, count?: number) => void;
  onDuplicateField?: (fieldId: string) => void;
  onFreezeColumn?: (fieldId: string | null) => void;
  onIndividualFreezeColumn?: (fieldId: string) => void;
  onDeleteField?: (fieldId: string) => void;
  onRenameField: (fieldId: string, name: string) => void;
  onChangeFieldType: (fieldId: string, type: FieldType) => void;
  onReorderFields: (sourceId: string | string[], targetId: string) => void;
  onReorderRecords: (sourceId: string, targetId: string) => void;
  onResizeCol: (fieldId: string, width: number) => void;
  onUpdateField: (fieldId: string, updates: Partial<Field>) => void;
  onSortField?: (fieldId: string, direction: 'asc'|'desc'|null) => void;
  onFilterField?: (fieldId: string, operator: string, value: any) => void;
  sortConfig?: { fieldId: string, direction: 'asc'|'desc' } | null;
  filterConfig?: any[]; // Array of FilterRules
  groupConfig?: { fieldId: string, direction: 'asc'|'desc' }[];
  rowHeight: 'short'|'medium'|'tall'|'extra';
  modelSettings: any;
  lang?: 'en' | 'zh';
  globalAttachmentPropsMap?: Map<string, AttachmentReviewProps>;
  username?: string;
  gallerySettings?: any;
  onGallerySettingsChange?: (settings: any) => void;
  foldedGroups?: string[];
  onFoldedGroupsChange?: (groups: string[]) => void;
  onUpdateCellLinks?: (links: Record<string, string>) => void;
  onRegisterAgentGenerationApi?: (api: any | null) => void;
}

export const resolveFieldValueForAI = (val: any, refField: Field, record: any, allFields: Field[]) => {
  if (refField.type === 'formula') {
    let displayValue: any = '';
    if (refField.prompt) {
      let formulaStr = refField.prompt;
      const variableNames: string[] = [];
      const variableValues: any[] = [];
      
      if (refField.refFields) {
        refField.refFields.forEach(refId => {
          const varRefField = allFields.find(f => f.id === refId);
          if (varRefField) {
            let valToUse = resolveFieldValueForAI(record[refId], varRefField, record, allFields);
            if (varRefField.type === 'singleSelect' || varRefField.type === 'multiSelect') {
              if (valToUse) {
                const valArray = Array.isArray(valToUse) ? valToUse : (typeof valToUse === 'string' ? valToUse.split(',').map(s=>s.trim()) : [valToUse]);
                const mapped = valArray.map(v => varRefField.options?.find((o:any) => o.id === v)?.name || v);
                valToUse = mapped.length === 1 && !Array.isArray(record[refId]) && varRefField.type === 'singleSelect' ? mapped[0] : mapped.join(', ');
              }
            }
            const varName = 'VAR_' + refId.replace(/[^a-zA-Z0-9]/g, '_');
            const safeFieldName = varRefField.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            formulaStr = formulaStr.replace(new RegExp(`{${safeFieldName}}`, 'g'), varName);
            variableNames.push(varName);
            variableValues.push(valToUse === undefined || valToUse === null ? '' : valToUse);
          }
        });
      }

      let jsFormula = formulaStr;
      if (jsFormula.startsWith('=')) {
        jsFormula = jsFormula.substring(1).replace(/&/g, '+');
      }

      try {
        const fn = new Function(...variableNames, `return (${jsFormula});`);
        displayValue = fn(...variableValues);
      } catch (jsErr) {
        // fallback legacy evaluate
      }
    }
    return displayValue;
  }

  if (!val) return val;
  if (refField.type === 'singleSelect' || refField.type === 'multiSelect') {
    const valArray = Array.isArray(val) ? val : (typeof val === 'string' ? val.split(',').map(s=>s.trim()) : [val]);
    const mapped = valArray.map(v => refField.options?.find(o => o.id === v)?.name || v);
    return mapped.length === 1 && !Array.isArray(val) && refField.type === 'singleSelect' ? mapped[0] : mapped.join(', ');
  }
  return val;
};

export const resolveTemplateString = (templateStr: string, fields: Field[], record: any) => {
  if (!templateStr) return '';
  let str = templateStr;
  fields.forEach(f => {
      let val = record[f.id];
      val = resolveFieldValueForAI(val, f, record, fields);
      if (Array.isArray(val)) val = val.map(v => v?.name || String(v?.url || v)).join(', ');
      else val = typeof val === 'object' ? JSON.stringify(val) : String(val || '');
      
      const marker = `{${f.name}}`;
      if (str.includes(marker)) {
          str = str.split(marker).join(val);
      }
  });
  return str;
};

const hasFieldReference = (value: unknown) => /\{[^{}]+\}/.test(String(value || ''));

const QWEN_CONSISTENCY_LORA_MODELS = new Set([
  'qwen-image-2.1',
  'qwen-image-2.1-local',
  'qwen-image-2.1-transparent-local',
  'qwen-image-2.1-consistency-local'
]);

const supportsQwenConsistencyLora = (model: unknown) => (
  QWEN_CONSISTENCY_LORA_MODELS.has(String(model || '').trim().toLowerCase())
);

const resolveLoraProfilesForRecord = (profiles: readonly string[] | undefined, fields: Field[], record: any) => (
  parseResolvedLoraProfiles((profiles || []).map(profile => resolveTemplateString(profile, fields, record)))
);

const resolveImageLoraProfilesForRecord = (
  config: Field['aiImageConfig'] | undefined,
  resolvedModel: string,
  fields: Field[],
  record: any
) => {
  if (hasFieldReference(config?.modelTemplate)) {
    return supportsQwenConsistencyLora(resolvedModel) ? ['consistency'] : [];
  }
  return resolveLoraProfilesForRecord(config?.loraProfiles, fields, record);
};

const useDefaultGifControls = (config: Field['aiImageConfig'] | undefined) => (
  hasFieldReference(config?.modelTemplate) || hasFieldReference(config?.outputFormat)
);

const resolveFilenameAndFolder = (filenameTemplate: string, folderPathTpl: string, fields: Field[], record: any) => {
   let filename = resolveTemplateString(filenameTemplate || 'image', fields, record).trim();
   let folderPath = resolveTemplateString(folderPathTpl || '', fields, record).trim();
   let zipPath = '';

   const normalizedTemplate = filename.replace(/\\/g, '/');
   if (normalizedTemplate.includes('/')) {
     const parts = normalizedTemplate.split('/');
     filename = parts.pop() || 'image';
     const subDir = parts.join('/');
     folderPath = folderPath ? `${folderPath}/${subDir}` : subDir;
     zipPath = subDir;
   }
   return { filename, folderPath, zipPath };
};

export function imageOutputConfig(field:Field, fields:Field[], record:any, sourceUrl?:string) {
  const cfg = field.aiImageConfig || {};
  if (!cfg.filenameTemplate && !cfg.folderPath && !cfg.isRetouchMode) return {filename:'',folderPath:''};
  const {filename,folderPath} = resolveFilenameAndFolder(cfg.filenameTemplate || 'image', cfg.folderPath || '', fields, record);
  if (!cfg.isRetouchMode) return {filename,folderPath};
  const first = getFirstRetouchSourceItem({sourceImageTemplate:[field.prompt,cfg.sourceImageTemplate].join(' ')}, fields, record);
  let file = String((typeof first==='string' ? first : first?.url) || sourceUrl || '').trim();
  if (/^local-(img|video):\/\//.test(file)) file = decodeURIComponent(file.replace(/^local-(img|video):\/\//,''));
  file = file.replace(/^file:\/\//,'').replace(/^\/([a-z]:)/i,'$1').replace(/\\/g,'/');
  const split = file.lastIndexOf('/');
  if (split<0 || /^(blob:|data:|https?:)/i.test(file)) return {filename,folderPath};
  const stem = file.slice(split+1).replace(/\.[^.]+$/,'');
  return {filename:stem+'-gan',folderPath:cfg.saveToSourceFolder ? file.slice(0,split+1) : folderPath};
}

type ExportMediaType = 'all' | 'image' | 'video' | 'audio';
type DetectedMediaType = Exclude<ExportMediaType, 'all'>;

const MEDIA_EXTENSIONS: Record<DetectedMediaType, Set<string>> = {
  image: new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff', 'psd', 'psb', 'ai', 'pdf']),
  video: new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'mpg', 'mpeg']),
  audio: new Set(['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma'])
};

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/vnd.adobe.photoshop': 'psd',
  'application/pdf': 'pdf',
  'application/postscript': 'ai',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus'
};

const getPathExtension = (value: unknown): string => {
  const clean = exportPath(value).replace(/\\/g, '/');
  const match = clean.match(/\.([a-z0-9]+)$/i);
  return match?.[1]?.toLowerCase() || '';
};

const detectExportMediaType = (item: any, url: string): DetectedMediaType => {
  const mime = String(item?.type || item?.mimeType || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';

  const lowerUrl = String(url || '').toLowerCase();
  if (lowerUrl.startsWith('data:video') || lowerUrl.startsWith('local-video:')) return 'video';
  if (lowerUrl.startsWith('data:audio') || lowerUrl.startsWith('local-audio:')) return 'audio';
  if (lowerUrl.startsWith('data:image') || lowerUrl.startsWith('local-img:')) return 'image';

  const extension = getPathExtension(item?.name) || getPathExtension(url);
  if (MEDIA_EXTENSIONS.video.has(extension)) return 'video';
  if (MEDIA_EXTENSIONS.audio.has(extension)) return 'audio';
  if (MEDIA_EXTENSIONS.image.has(extension)) return 'image';

  // Preserve compatibility with legacy image attachments whose signed URL has
  // neither a file extension nor MIME metadata.
  return 'image';
};

const getExportExtension = (item: any, url: string, mediaType: DetectedMediaType): string => {
  const existingExtension = getPathExtension(item?.name) || getPathExtension(url);
  if (existingExtension) return existingExtension;

  const dataUrlMime = String(url || '').match(/^data:([^;,]+)/i)?.[1] || '';
  const mime = String(item?.type || item?.mimeType || dataUrlMime).toLowerCase().split(';', 1)[0];
  return MIME_EXTENSIONS[mime] || (mediaType === 'video' ? 'mp4' : mediaType === 'audio' ? 'mp3' : 'png');
};

const ensureExportFilename = (baseFilename: string, extension: string): string => {
  return getPathExtension(baseFilename) ? baseFilename : `${baseFilename}.${extension}`;
};

const BatchDownloadPopup = ({ 
  selectedCells, 
  data, 
  visibleFields, 
  lang, 
  onClose,
  triggerDownload,
  globalAttachmentPropsMap
}: { 
  selectedCells: Set<string>; 
  data: GridData; 
  visibleFields: Field[]; 
  lang: string; 
  onClose: () => void;
  triggerDownload: (url: string, filename: string, folderPath?: string) => Promise<string | undefined>;
  globalAttachmentPropsMap: Map<string, AttachmentReviewProps>;
}) => {
  // ratings index 0 is unrated, 1-5 is stars
  const [layerScope,setLayerScope]=useState('cover');
  const [selectedRatings, setSelectedRatings] = useState<Record<number, boolean>>({ 0: false, 1: false, 2: false, 3: false, 4: false, 5: false });
  const [selectedMediaType, setSelectedMediaType] = useState<ExportMediaType>('all');
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });

  const getFilteredFiles = () => {
     const selectedArr = Array.from(selectedCells).map(s => { const [r, c] = s.split(','); return { r: parseInt(r), c: parseInt(c) }; });
     const units:any[]=[];
     let hasLayers=false;
     const ratings=Object.keys(selectedRatings).map(Number).filter(r=>selectedRatings[r]);

     selectedArr.forEach(({r, c}) => {
        const record = data.records[r];
        const field = visibleFields[c];
        if (!record || !field || (field.type !== 'attachment' && field.type !== 'aiImage' && field.type !== 'aiVideo')) return;

        const val = record[field.id];
        if (!val) return;

        let items: any[] = [];
        if (Array.isArray(val)) items = val;
        else if (typeof val === 'string' && val.trim()) items = val.split(',').map(u => ({ url: u.trim() }));
        else if (typeof val === 'object' && !Array.isArray(val)) items = [val];

        const cfg = field.type === 'aiVideo' ? (field.aiVideoConfig || {}) : (field.aiImageConfig || {});
        const hasConfig = Object.keys(cfg).length > 0 || cfg.filenameTemplate || cfg.folderPath;
        const { filename: baseFilename, folderPath, zipPath } = resolveFilenameAndFolder(cfg.filenameTemplate || 'media', cfg.folderPath || '', data.fields, record);

        const plans=exportUnits(items,layerScope,ratings,url=>globalAttachmentPropsMap.get(normalizeAttachmentKey(url))?.rating??0);
        hasLayers ||= plans.some(p=>p.grouped);
        let activeIndex=0;
        for(const plan of plans){
          const mediaType=detectExportMediaType(plan.item,plan.url);
          if(selectedMediaType!=='all' && mediaType!==selectedMediaType)continue;
          activeIndex++;
          const ext=getExportExtension(plan.item,plan.url,mediaType);
          const generated=ensureExportFilename(baseFilename+(plans.length>1?'_'+activeIndex:''),ext);
          const name=!hasConfig&&plan.item?.name?plan.item.name:generated;
          const coverName=cfg.filenameTemplate?generated:(plan.url.split(/[\\/]/).pop()||name);
          const stem=coverName.replace(/\.png$/i,'').replace(/[<>:"/\\|?*]/g,'_');
          units.push({...plan,stem,name,folder:zipPath});
        }
     });
     return {files:nameUnits(units),hasLayers};
  };

  const {files,hasLayers} = useMemo(getFilteredFiles,[selectedCells,data,visibleFields,selectedRatings,selectedMediaType,globalAttachmentPropsMap,layerScope]);

  const toggleRating = (r: number) => setSelectedRatings(prev => ({ ...prev, [r]: !prev[r] }));

  const handleZipDownload = async () => {
    if (files.length === 0) return;
    setIsProcessing(true);
    setProgress({ current: 0, total: files.length });
    
    const zip = new JSZip();
    const w = window as any;
    const isElectron = !!(w.electronAPI || w.electron);
    
    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
            let blob: Blob;
            if (file.url.startsWith('data:')) {
                const res = await fetch(file.url);
                blob = await res.blob();
            } else if (isElectron && w.electronAPI?.readLocalFile) {
                // Try reading local file via IPC for Electron
                const base64Data = await w.electronAPI.readLocalFile(file.url);
                if (base64Data) {
                    const res = await fetch(`data:application/octet-stream;base64,${base64Data}`);
                    blob = await res.blob();
                } else {
                    const res = await fetch(file.url);
                if(!res.ok) throw Error('HTTP '+res.status);
                    blob = await res.blob();
                }
            } else {
                const res = await fetch(file.url);
                if(!res.ok) throw Error('HTTP '+res.status);
                blob = await res.blob();
            }
            const path = file.zipPath ? `${file.zipPath}/${file.filename}` : file.filename;
            zip.file(path, blob);
        } catch (e) {
            setIsProcessing(false);
            alert((lang==='en'?'ZIP export failed: ':'打包失败，请检查文件：')+file.filename);
            return;
        }
        setProgress({ current: i + 1, total: files.length });
    }

    try {
        const content = await zip.generateAsync({ type: 'blob' });
        const exportLabel = selectedMediaType === 'all' ? 'attachments' : `${selectedMediaType}s`;
        saveAs(content, `${exportLabel}_${new Date().getTime()}.zip`);
    } catch (e) {
        console.error("Failed to generate zip", e);
    }
    
    setIsProcessing(false);
    onClose();
  };

  const handleLocalSave = async () => {
    if (files.length === 0) return;
    
    const w = window as any;
    let baseDir = '';
    if (w.electronAPI?.selectDirectory) {
        baseDir = await w.electronAPI.selectDirectory();
        if (!baseDir) return; // User canceled
    }

    setIsProcessing(true);
    setProgress({ current: 0, total: files.length });

    try {
      const planned=baseDir && w.electronAPI?.getLocalFileStatus
        ? await avoidGroupCollisions(files,async (folder,name)=>(await w.electronAPI.getLocalFileStatus([baseDir,folder,name].filter(Boolean).join('/')))?.exists===true)
        : files;
      for (const [i,file] of planned.entries()) {
        const folder=[baseDir,file.zipPath].filter(Boolean).join('/');
        if(baseDir && w.electronAPI?.downloadFile){
          await w.electronAPI.downloadFile({url:file.url,filename:file.filename,folderPath:folder});
        } else await triggerDownload(file.url,file.filename,folder);
        setProgress({current:i+1,total:planned.length});
      }
      onClose();
    } catch(error:any) {
      alert((lang==='en'?'Export interrupted: ':'导出中断，已保存的文件仍保留：')+error.message);
    } finally {setIsProcessing(false)}
  };

  const isElectron = !!((window as any).electronAPI || (window as any).electron);

  return createPortal(
    <div className="fixed inset-0 z-[999999] flex items-center justify-center bg-black/50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[92vh] overflow-y-auto p-6 relative">
        <h2 className="text-xl font-semibold mb-4">{lang === 'en' ? 'Batch Export Attachments' : '批量导出附件'}</h2>
        <button onClick={onClose} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"><X className="w-5 h-5"/></button>

        <div className="mb-5">
          <label className="text-sm font-medium text-gray-700 block mb-2">{lang === 'en' ? 'Attachment Type' : '附件类型'}</label>
          <div className="grid grid-cols-4 gap-2">
            {([
              ['all', lang === 'en' ? 'All' : '全部'],
              ['image', lang === 'en' ? 'Images' : '图片'],
              ['video', lang === 'en' ? 'Videos' : '视频'],
              ['audio', lang === 'en' ? 'Audio' : '音频']
            ] as [ExportMediaType, string][]).map(([type, label]) => (
              <button
                key={type}
                onClick={() => setSelectedMediaType(type)}
                className={`rounded-md border px-2 py-2 text-sm transition-colors ${selectedMediaType === type ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        
        {hasLayers && (selectedMediaType==='all'||selectedMediaType==='image') && <fieldset className="mb-5" disabled={isProcessing}>
          <legend className="text-sm font-medium text-gray-700 mb-2">{lang==='en'?'Layer scope':'图层范围'}</legend>
          <div className="grid grid-cols-4 gap-1.5">
            {exportScopes.map((scope,i)=><button key={scope} aria-pressed={scope===layerScope} onClick={()=>setLayerScope(scope)}
              className={`rounded-md border py-2 text-xs transition-colors ${scope===layerScope?'border-blue-500 bg-blue-50 text-blue-700':'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
              {(lang==='en'?['Cover','Group','Layers','Individual']:['仅成品','整组导出','仅源图层','全部独立筛选'])[i]}
            </button>)}
          </div>
          <p className="mt-2 text-xs text-gray-500">{(lang==='en'
            ? ['Filter finished images by rating.','Cover rating selects the entire group.','Filter source layers by their own ratings.','Filter each cover and source separately.']
            : ['按成品星级筛选，不含源图层。','按成品星级选组，带上组内所有源图层。','按每层自己的星级筛选，不含合成成品。','成品和源图层分别按自己的星级筛选。'])[exportScopes.indexOf(layerScope)]}</p>
        </fieldset>}
        <div className="mb-6">
          <label className="text-sm font-medium text-gray-700 block mb-2">{lang === 'en' ? 'Filter by Star Rating' : '按标星筛选附件'}</label>
          <div className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4, 5].map(r => (
              <button
                key={r}
                onClick={() => toggleRating(r)}
                className={`px-3 py-1.5 rounded-full text-sm font-medium flex items-center transition-colors ${selectedRatings[r] ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-500'}`}
              >
                {r === 0 ? (lang === 'en' ? 'Unrated' : '无标星') : (
                  <>
                    <Star className={`w-3.5 h-3.5 mr-1 ${selectedRatings[r] ? 'fill-blue-700 text-blue-700' : 'fill-transparent'}`} /> {r}
                  </>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="text-sm text-gray-600 mb-6">
           {lang === 'en' ? 'Attachments to export:' : '待导出附件数量：'} <strong className="text-gray-900">{files.length}</strong>
        </div>

        {isProcessing && (
           <div className="mb-4">
              <div className="w-full bg-gray-200 rounded-full h-2 mb-1">
                 <div className="bg-blue-600 h-2 rounded-full transition-all" style={{ width: `${(progress.current / progress.total) * 100}%` }}></div>
              </div>
              <div className="text-xs text-gray-500 text-right">{progress.current} / {progress.total}</div>
           </div>
        )}

        <div className="flex justify-end gap-3">
          <button 
             disabled={files.length === 0 || isProcessing}
            onClick={handleZipDownload}
            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
          >
             {lang === 'en' ? 'Download ZIP' : '打包下载 (ZIP)'}
          </button>
          {isElectron && (
             <button 
               disabled={files.length === 0 || isProcessing}
               onClick={handleLocalSave}
               className="px-4 py-2 border border-blue-600 text-blue-600 rounded-md hover:bg-blue-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
             >
                {lang === 'en' ? 'Batch Save Locally' : '批量另存至本地'}
             </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

type MediaReferenceItem = {
  url: string;
  trimData?: MediaTrimData;
  [key: string]: any;
};

const collectMediaReferenceItems = (templates: string[], fields: Field[], record: BaseRecord): MediaReferenceItem[] => {
  const mediaFieldTypes = new Set<FieldType>(['attachment', 'aiImage', 'aiVideo', 'url']);
  const firstPositions = new Map<string, number>();
  let offset = 0;

  templates.filter(Boolean).forEach(template => {
    fields.forEach(field => {
      if (!mediaFieldTypes.has(field.type)) return;
      const marker = `{${field.name}}`;
      const index = template.indexOf(marker);
      if (index < 0) return;
      const absolutePosition = offset + index;
      const previous = firstPositions.get(field.id);
      if (previous === undefined || absolutePosition < previous) firstPositions.set(field.id, absolutePosition);
    });
    offset += template.length + 1;
  });

  const orderedFields = fields
    .filter(field => firstPositions.has(field.id))
    .sort((a, b) => (firstPositions.get(a.id) || 0) - (firstPositions.get(b.id) || 0));

  const output: MediaReferenceItem[] = [];
  orderedFields.forEach(field => {
    const items = works(normalizeAttachmentItems(record[field.id]));
    items.forEach(item => {
      const url = String(item?.url || '').trim();
      if (!url || isNetworkJobCellItem(item)) return;
      output.push({ ...item, url });
    });
  });
  return output;
};

const getBase64ImageParts = async (templateStr: string, fields: Field[], record: any, aiOptions: any = null) => {
  const parts: any[] = [];
  const dataUrlsOut: string[] = [];
  const originalUrlsOut: string[] = [];
  const sourceUrlsOut: string[] = [];
  if (!templateStr) return { cleanString: '', parts, dataUrls: dataUrlsOut, originalUrls: originalUrlsOut, sourceUrls: sourceUrlsOut };
  let str = templateStr;
  
  // Sort fields by their first occurrence in the template string to ensure parts are ordered correctly
  const orderedFields = [...fields].filter(f => str.includes(`{${f.name}}`)).sort((a, b) => {
    return str.indexOf(`{${a.name}}`) - str.indexOf(`{${b.name}}`);
  });

  for (let f of orderedFields) {
    const marker = `{${f.name}}`;
    if (str.includes(marker)) {
      let val = record[f.id];
      if(Array.isArray(val)) val=works(val);
      if (f.type === 'attachment' || f.type === 'aiImage') {
        const urls: string[] = [];
        const items: any[] = [];
        if (Array.isArray(val)) {
          val.forEach((v: any) => { urls.push(String(v?.url || v)); items.push(v); });
        } else if (typeof val === 'string') {
          val.split(',').forEach(v => { urls.push(v.trim()); items.push(null); });
        } else if (val) {
          urls.push(String(val?.url || val)); items.push(val);
        }
        
        const dataUrls: string[] = [];
        for (let i = 0; i < urls.length; i++) {
          const u = urls[i];
          const item = items[i];
          if (!u.trim()) continue;
          
          let fetchUrl = u;
          if (fullImageBlobCache.has(u)) {
             fetchUrl = fullImageBlobCache.get(u)!;
          } else if (!u.startsWith('data:') && !u.startsWith('http') && !u.startsWith('blob:') && !u.startsWith('file:')) {
             fetchUrl = `file://${u.replace(/\\/g, '/')}`;
          }

          // Video/audio references are passed as media paths to the desktop backend.
          // Do not read the entire source into renderer Base64 just to discover the URL.
          const referencedMediaType = detectExportMediaType(item || {}, u);
          if (referencedMediaType === 'video' || referencedMediaType === 'audio') {
             dataUrls.push(fetchUrl);
             dataUrlsOut.push(fetchUrl);
             originalUrlsOut.push(fetchUrl);
             sourceUrlsOut.push(fetchUrl);
             continue;
          }

          if (fetchUrl.startsWith('data:')) {
            let mime = fetchUrl.match(/data:(.*?);/)?.[1] || 'image/jpeg';
            let b64 = fetchUrl.split(',')[1];
            
            if (mime.startsWith('image/') && !mime.includes('svg') && mime !== 'image/jpeg') {
                try {
                    b64 = await new Promise<string>((resolve) => {
                        const img = new Image();
                        img.onload = () => {
                            const canvas = document.createElement('canvas');
                            canvas.width = img.width;
                            canvas.height = img.height;
                            const ctx = canvas.getContext('2d');
                            if (ctx) {
                                ctx.drawImage(img, 0, 0);
                                const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
                                mime = 'image/jpeg';
                                resolve(dataUrl.split(',')[1] || b64);
                            } else {
                                resolve(b64);
                            }
                        };
                        img.onerror = () => resolve(b64);
                        img.src = fetchUrl;
                    });
                } catch(e) {
                    console.error("Failed to convert data: URL to jpeg:", e);
                }
            }

            parts.push({ inlineData: { mimeType: mime, data: b64 } });
            const finalDataUrl = `data:${mime};base64,${b64}`;
            dataUrls.push(finalDataUrl);
            dataUrlsOut.push(finalDataUrl);
            originalUrlsOut.push(fetchUrl);
            sourceUrlsOut.push(fetchUrl);
          } else {
            let b64: string | null = null;
            let mime = 'image/jpeg';
            
            if (fetchUrl.startsWith('file://')) {
               const w = window as any;
               mime = u.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
               
               if (!b64 && w.electronAPI && w.electronAPI.readLocalFile) {
                  try {
                     const res = await w.electronAPI.readLocalFile(u, { optimizeImage: true, returnMime: true });
                     if (res) {
                         if (typeof res === 'string') {
                             b64 = res;
                         } else {
                             b64 = res.data;
                             if (res.mime) mime = res.mime;
                         }
                     }
                  } catch (e) {
                     console.error("Local file read via electronAPI failed:", e);
                  }
               }

               if (!b64 && w.require && typeof w.require === 'function') {
                  try {
                     const fs = w.require('fs');
                     const buffer = fs.readFileSync(u);
                     b64 = buffer.toString('base64');
                  } catch (e) {
                     console.error("Local fs read failed:", e);
                  }
               }
            }

            if (!b64) {
               try {
                 const res = await fetch(fetchUrl);
                 const blob = await res.blob();
                 mime = blob.type || mime;
                 if (mime.startsWith('image/') && !mime.includes('svg')) {
                     b64 = await new Promise<string>((resolve) => {
                         const img = new Image();
                         img.onload = () => {
                             const canvas = document.createElement('canvas');
                             canvas.width = img.width;
                             canvas.height = img.height;
                             const ctx = canvas.getContext('2d');
                             if (ctx) {
                                 ctx.drawImage(img, 0, 0);
                                 const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
                                 mime = 'image/jpeg';
                                 resolve(dataUrl.split(',')[1] || '');
                             } else {
                                 const reader = new FileReader();
                                 reader.onloadend = () => resolve((reader.result as string).split(',')[1] || '');
                                 reader.readAsDataURL(blob);
                             }
                         };
                         img.onerror = () => {
                             const reader = new FileReader();
                             reader.onloadend = () => resolve((reader.result as string).split(',')[1] || '');
                             reader.readAsDataURL(blob);
                         };
                         img.src = URL.createObjectURL(blob);
                     });
                 } else {
                     b64 = await new Promise<string>((resolve) => {
                       const reader = new FileReader();
                       reader.onloadend = () => {
                         const result = reader.result as string;
                         resolve(result.split(',')[1] || '');
                       };
                       reader.readAsDataURL(blob);
                     });
                 }
               } catch(e) {
                 console.error("Could not load image reference:", u, "via fetchUrl:", fetchUrl, e);
               }
            }
            
            let wasCropped = false;
            if (b64 && item?.cropData) {
               try {
                  const crop = item.cropData;
                  const cropped = await new Promise<{b64:string, mime:string}>((resolve) => {
                     const img = new Image();
                     img.onload = () => {
                        let naturalCropX: number;
                        let naturalCropY: number;
                        let naturalCropW: number;
                        let naturalCropH: number;
                        if (crop.unit === 'ratio') {
                           naturalCropX = Number(crop.x) * img.naturalWidth;
                           naturalCropY = Number(crop.y) * img.naturalHeight;
                           naturalCropW = Number(crop.width) * img.naturalWidth;
                           naturalCropH = Number(crop.height) * img.naturalHeight;
                        } else {
                           if (!crop.imgW || !crop.imgH || !crop.naturalW || !crop.naturalH || !crop.scale || !crop.maskW || !crop.maskH) {
                              resolve({b64: b64 as string, mime});
                              return;
                           }
                           const cropX = crop.imgW * crop.scale / 2 - crop.x - crop.maskW / 2;
                           const cropY = crop.imgH * crop.scale / 2 - crop.y - crop.maskH / 2;
                           naturalCropX = (cropX / crop.scale) * (crop.naturalW / crop.imgW);
                           naturalCropY = (cropY / crop.scale) * (crop.naturalH / crop.imgH);
                           naturalCropW = (crop.maskW / crop.scale) * (crop.naturalW / crop.imgW);
                           naturalCropH = (crop.maskH / crop.scale) * (crop.naturalH / crop.imgH);
                        }

                        const targetW = naturalCropW;
                        const targetH = naturalCropH;
                        
                        const cvs = document.createElement('canvas');
                        cvs.width = targetW;
                        cvs.height = targetH;
                        const ctx = cvs.getContext('2d');
                        if (ctx) {
                           ctx.fillStyle = '#000';
                           ctx.fillRect(0, 0, targetW, targetH);
                           ctx.drawImage(img, naturalCropX, naturalCropY, naturalCropW, naturalCropH, 0, 0, targetW, targetH);
                           const dUrl = cvs.toDataURL('image/jpeg', 0.95);
                           resolve({ b64: dUrl.split(',')[1], mime: 'image/jpeg' });
                        } else {
                           resolve({ b64: b64 as string, mime });
                        }
                     };
                     img.onerror = () => resolve({b64: b64 as string, mime});
                     img.src = `data:${mime};base64,${b64}`;
                  });
                  if (cropped.b64 !== b64) {
                      wasCropped = true;
                  }
                  b64 = cropped.b64;
                  mime = cropped.mime;
               } catch (e) {
                  console.error("Image crop failed:", e);
               }
            }

            if (b64) {
               parts.push({ inlineData: { mimeType: mime, data: b64 } });
               const finalDataUrl = `data:${mime};base64,${b64}`;
               dataUrls.push(finalDataUrl);
               dataUrlsOut.push(finalDataUrl);
               originalUrlsOut.push(fetchUrl.startsWith('blob:') || wasCropped ? finalDataUrl : fetchUrl);
               sourceUrlsOut.push(fetchUrl);
            } else {
               dataUrls.push(u); 
               dataUrlsOut.push(u);
               originalUrlsOut.push(fetchUrl.startsWith('blob:') ? u : fetchUrl);
               sourceUrlsOut.push(fetchUrl);
            }
          }
        }
        str = str.split(marker).join(dataUrls.join(' '));
      } else {
         val = resolveFieldValueForAI(val, f, record, fields);
         if (Array.isArray(val)) val = val.map(v => v?.name || String(v?.url || v)).join(', ');
         else val = typeof val === 'object' ? JSON.stringify(val) : String(val || '');
         str = str.split(marker).join(val);
      }
    }
  }

  return { cleanString: str, parts, dataUrls: dataUrlsOut, originalUrls: originalUrlsOut, sourceUrls: sourceUrlsOut };
};

const triggerDownload = async (url: string, filename: string, folderPath?: string): Promise<string | undefined> => {
  const w = window as any;

  // 1. 优先尝试咱们最新挂载的安全 API (此时 main.js 会全权处理重名逻辑并返回最新目标路径)
  if (w.electronAPI && w.electronAPI.downloadFile) {
    try {
      const finalSavedPath = await w.electronAPI.downloadFile({ url, filename, folderPath });
      return finalSavedPath || (folderPath ? `${folderPath}/${filename}` : undefined);
    } catch (e) {
      console.error("ElectronAPI download failed:", e);
    }
  } else if (w.electron && w.electron.downloadFile) {
    try {
      const finalSavedPath = await w.electron.downloadFile({ url, filename, folderPath });
      return finalSavedPath || (folderPath ? `${folderPath}/${filename}` : undefined);
    } catch (e) {
      console.error("Electron download failed:", e);
    }
  }

  // 2. 只有上面都没有时，才降级使用 nodeIntegration（但如果是新架构 nodeIntegration 为 false 时，本段不会被执行）
  if (w.require && folderPath) {
    try {
      const fs = w.require('fs');
      const pathNode = w.require('path');
      if (!fs.existsSync(folderPath)) fs.mkdirSync(folderPath, { recursive: true });
      
      let fullPath = pathNode.join(folderPath, filename);
      // 👇 防覆盖逻辑：如果本地直接通过 fs 落盘（降级方案），也要确保不覆盖
      if (fs.existsSync(fullPath)) {
        let parsedExt = pathNode.extname(filename);
        let parsedBase = pathNode.basename(filename, parsedExt);
        let finalName = filename;
        let counter = 1;

        const match = parsedBase.match(/-(\d+)$/);
        if (match) {
           counter = parseInt(match[1], 10);
           parsedBase = parsedBase.substring(0, parsedBase.length - match[0].length);
        }

        while (fs.existsSync(fullPath)) {
           finalName = `${parsedBase}-${counter}${parsedExt}`;
           fullPath = pathNode.join(folderPath, finalName);
           counter++;
        }
      }

      let buffer: any;
      if (url.startsWith('data:')) {
         buffer = w.require('buffer').Buffer.from(url.split(',')[1], 'base64');
      } else {
         const arrayBuf = await (await fetch(url)).arrayBuffer();
         buffer = w.require('buffer').Buffer.from(arrayBuf);
      }
      // 注意：这里不再做复杂的文件去重，交给 main.js 更合适
      fs.writeFileSync(fullPath, buffer);
      return fullPath;
    } catch (e) {
      console.error("Node fs integration writing failed:", e);
    }
  }

  // 3. 尝试其他通用的 IPC Renderer 方式
  const ipc = w.ipcRenderer || (w.electron?.ipcRenderer) || (w.electronAPI?.ipcRenderer);
  if (ipc && folderPath) {
    try {
      if (ipc.invoke) {
         try {
           const finalSavedPath = await ipc.invoke('download-file', { url, filename, folderPath });
           if (finalSavedPath) return finalSavedPath;
         } catch(e) {}
      }
      // Fire and forget fallback 
      ipc.send('save-file-silent', { url, filename, folderPath });
      return folderPath + (folderPath.includes('\\') ? '\\' : '/') + filename;
    } catch (e) {
      console.error("IPC save failed:", e);
    }
  }

  // Plan B: Do NOT fallback to browser dialogue if the user explicitly wants silent saving to a folderPath!
  if (folderPath) {
     console.warn(`[Plan B] 无法找到 Electron 或 Node 环境来执行静默物理写入 (目录: ${folderPath})。当前已取消下载，保留线上图片地址，以避免恼人的浏览器弹窗。请在 Electron 设置中开启 nodeIntegration 或添加 preload IPC 服务。`);
     // Return an empty string or undefined so the caller uses the original network/base64 URL
     return undefined; 
  }

  // Fallback to standard browser download ONLY IF it's a manual click without a folderPath configured.
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || 'image.png';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return undefined;
};

const gallerySettingsCache = new Map<string, any>();

function ImageReviewView({ tableId = 'default', data, lang, onPreviewImage, gallerySettings, onGallerySettingsChange, groupConfig, foldedGroups, onFoldedGroupsChange }: { tableId?: string, data: any, lang: string, onPreviewImage: CellProps['onPreviewImage'], gallerySettings?: any, onGallerySettingsChange?: (s: any) => void, groupConfig?: any[], foldedGroups?: string[], onFoldedGroupsChange?: (g: string[]) => void }) {
    const reviewViewportRef = useRef<HTMLDivElement>(null);
    const refreshingRef = useRef(false);
    const mountedRef = useRef(true);
    const [refreshing, setRefreshing] = useState(false);
    const [reviewNotice, setReviewNotice] = useState('');
    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    const refreshVisibleImages = async () => {
        const viewport = reviewViewportRef.current;
        if (!viewport || refreshingRef.current) return;
        refreshingRef.current = true;
        setRefreshing(true);
        setReviewNotice('');
        try {
            const result = await refreshVisibleGridThumbnails(viewport);
            if (mountedRef.current) {
                const updated = lang === 'en'
                    ? [result.thumbnailSucceeded ? `${result.thumbnailSucceeded} thumbnail(s)` : '', result.fileStatusChecked ? `${result.fileStatusChecked} file status check(s)` : ''].filter(Boolean).join(', ')
                    : [result.thumbnailSucceeded ? `${result.thumbnailSucceeded} 张缩略图` : '', result.fileStatusChecked ? `${result.fileStatusChecked} 个文件状态` : ''].filter(Boolean).join('、');
                const failed = result.failures.length
                    ? (lang === 'en' ? `; ${result.failures.length} item(s) kept unchanged` : `；${result.failures.length} 项未更新，已保留原状态`)
                    : '';
                setReviewNotice(updated
                    ? `${lang === 'en' ? 'Updated ' : '已更新 '}${updated}${failed}`
                    : (lang === 'en' ? 'No visible local media to refresh' : '可视范围内没有可刷新的本地媒体'));
            }
        } finally {
            refreshingRef.current = false;
            if (mountedRef.current) setRefreshing(false);
        }
    };

    const openReviewMedia = async (path: string) => {
        try {
            const opened = await openMediaInConfiguredApp(path);
            if (!opened) console.warn('[External App] Open command reported failure:', path);
        } catch (error) {
            console.warn('[External App] Open command failed:', error);
        }
    };
    const defaultSettings = gallerySettings || gallerySettingsCache.get(tableId) || {
        statusFilter: 'all',
        ratingFilter: 'all',
        columnFilter: 'all',
        showRating: true,
        displayFieldIds: data.fields.length > 0 ? [data.fields[0].id] : [],
        refFieldIds: []
    };

    const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'resolved' | 'approved' | 'unannotated'>(defaultSettings.statusFilter);
    const [ratingFilter, setRatingFilter] = useState<'all' | '5' | '4' | '3' | '2' | '1' | '0'>(defaultSettings.ratingFilter);
    const [columnFilter, setColumnFilter] = useState<string>(defaultSettings.columnFilter);
    
    const [showRating, setShowRating] = useState(defaultSettings.showRating);
    const [displayFieldIds, setDisplayFieldIds] = useState<string[]>(defaultSettings.displayFieldIds);
    const [showDisplayFieldsMenu, setShowDisplayFieldsMenu] = useState(false);

    const [refFieldIds, setRefFieldIds] = useState<string[]>(defaultSettings.refFieldIds || []);
    const [showRefFieldsMenu, setShowRefFieldsMenu] = useState(false);

    useEffect(() => {
        const settings = { statusFilter, ratingFilter, columnFilter, showRating, displayFieldIds, refFieldIds };
        gallerySettingsCache.set(tableId, settings);
        if (onGallerySettingsChange) {
            onGallerySettingsChange(settings);
        }
    }, [tableId, statusFilter, ratingFilter, columnFilter, showRating, displayFieldIds, refFieldIds]);

    const imageFields = data.fields.filter((f: any) => f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo');

    const imagesMap = new Map();
    data.records.forEach((rec: any) => {
        data.fields.forEach((f: any) => {
            if (columnFilter !== 'all' && f.id !== columnFilter) return;
            if (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo') {
                const val = rec[f.id];
                if (val) {
                    let items: any[] = [];
                    if (Array.isArray(val)) items = val;
                    else if (typeof val === 'string' && val.trim() !== '') items = val.split(',').map((s: string) => ({ url: s.trim() }));
                    else if (typeof val === 'object' && !Array.isArray(val)) items = [val];

                    // One card per file. Keep the complete group from a single cell for the viewer.
                    const groups = layerSets(items);
                    items.forEach(item => {
                        const url = typeof item === 'string' ? item : item?.url;
                        if (!url) return;
                        const group = groups.get(item?.layer?.group);
                        if (group && group[0] !== item) return;
                        const existing = imagesMap.get(url);
                        if (!existing || (group && !existing.group) ||
                            (!!group === !!existing.group && (item.annotations?.length || 0) > (existing.item.annotations?.length || 0))) {
                            imagesMap.set(url, { url, group, item: typeof item === 'string' ? { url } : item, fieldId: f.id, record: rec });
                        }
                    });
                }
            }
        });
    });

    const allImages = Array.from(imagesMap.values());

    const enrichedImages = allImages.map(img => {
        const anns = img.item.annotations || [];
        let status = 'unannotated';
        if (anns.length > 0) {
            if (anns.some((a: any) => a.status === 'pending')) status = 'pending';
            else if (anns.some((a: any) => a.status === 'resolved')) status = 'resolved';
            else status = 'approved';
        }
        const rating = img.item.rating || 0;
        return { ...img, status, rating };
    });

    const displayImages = enrichedImages.filter(img => {
        if (statusFilter !== 'all' && img.status !== statusFilter) return false;
        if (ratingFilter !== 'all' && String(img.rating) !== ratingFilter) return false;
        return true;
    });

    const renderImageCard = (img: any, idx: number | string) => {
        const path = img.url;
        const image = isReviewImage(path, img.item.type);
        const mediaInfo = getMediaFileInfo(path, img.item.type);
        const professionalMedia = isProfessionalMedia(path, img.item.type);
        const canOpenInApp = !!reviewLocalPath(path) && !!((window as any).electronAPI?.openInExternalApp || (window as any).electronAPI?.openInPhotoshop);
        const infoTexts = displayFieldIds.map(id => {
            const f = data.fields.find((f: any) => f.id === id);
            const val = img.record[id];
            let text = val != null ? String(val) : '';
            if (f && (f.type === 'singleSelect' || f.type === 'multiSelect') && val) {
                const valArray = Array.isArray(val) ? val : (typeof val === 'string' ? val.split(',').map(s=>s.trim()) : [val]);
                const mapped = valArray.map(v => f.options?.find((o: any) => o.id === v)?.name || v);
                text = mapped.length === 1 && !Array.isArray(val) && f.type === 'singleSelect' ? mapped[0] : mapped.join(', ');
            }
            return { id, name: f?.name, text };
        }).filter(t => t.text);
        const hasInfo = showRating || infoTexts.length > 0;
        return (
            <div key={path} className="relative group w-[200px] h-auto flex flex-col bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden flex-shrink-0 cursor-pointer hover:shadow-md transition-shadow" onClick={() => {
                if (professionalMedia && !isInlinePreviewableProfessionalMedia(path, img.item.type)) {
                    void openReviewMedia(path);
                    return;
                }
                const fileItemsForPreview:any[] = [];
                let selected = 0;
                for (const entry of displayImages) {
                    if (entry.url === path) selected = fileItemsForPreview.length;
                    const reviewOrigin = { rowId: entry.record.id, fieldId: entry.fieldId };
                    for (const member of entry.group || [entry.item]) {
                        fileItemsForPreview.push({ ...member, reviewOrigin });
                    }
                }
                onPreviewImage(path, fileItemsForPreview, undefined, undefined, selected);
            }}>
                <div data-review-image={image ? path : undefined} className="group/review-image w-full h-[180px] shrink-0 relative border-b border-gray-100">
                    <ThumbnailImage path={path} alt={path} badgePosition="top-left" fileIconVariant="review" className="w-full h-full object-cover" />
                    {img.group && <span className="absolute bottom-1 left-1 flex items-center gap-1 rounded bg-black/50 px-1.5 py-0.5 text-white text-xs pointer-events-none" title="图层组">
                        <ReviewLayers size={13}/>{img.group.length-1} 层
                    </span>}
                    {image && (
                        <button
                            type="button"
                            aria-label={mediaInfo.appKind === 'vector' ? (lang === 'en' ? 'Open in vector app' : '在矢量图应用中打开') : (lang === 'en' ? 'Open in Photoshop' : '在 Photoshop 中打开')}
                            title={canOpenInApp ? (mediaInfo.appKind === 'vector' ? (lang === 'en' ? 'Open in the configured vector app' : '在已配置的矢量图应用中打开') : (lang === 'en' ? 'Open local original in Photoshop; save, then refresh' : '在 Photoshop 中打开本地原图；保存后点击刷新')) : (lang === 'en' ? 'Requires a local file in the desktop app' : '仅支持桌面版中的本地文件')}
                            disabled={!canOpenInApp}
                            onClick={e => { e.stopPropagation(); void openReviewMedia(path); }}
                            className="absolute bottom-0.5 right-0.5 bg-white/80 text-gray-700 rounded p-0.5 opacity-0 group-hover/review-image:opacity-100 focus-visible:opacity-100 pointer-events-none group-hover/review-image:pointer-events-auto focus-visible:pointer-events-auto flex items-center shadow-sm z-10 transition-opacity focus-visible:outline focus-visible:outline-indigo-500 disabled:cursor-not-allowed"
                        ><Palette className={cn('w-3.5 h-3.5 text-gray-500', mediaInfo.appKind === 'vector' ? 'hover:text-orange-500' : 'hover:text-indigo-500')} /></button>
                    )}
                    {img.status !== 'unannotated' && (
                        <div className={`absolute top-1 right-1 px-1.5 py-0.5 rounded text-[10px] text-white font-bold shadow-sm ${img.status === 'pending' ? 'bg-red-500' : img.status === 'resolved' ? 'bg-yellow-500' : 'bg-green-500'}`}>
                            {img.status === 'pending' ? '待处理' : img.status === 'resolved' ? '已处理' : '通过'}
                        </div>
                    )}
                </div>
                {hasInfo && (
                    <div className="p-2 h-auto flex flex-col justify-center bg-white shrink-0">
                        {showRating && img.rating > 0 && (
                            <div className="flex items-center gap-0.5 mb-1">
                                {Array.from({length: 5}).map((_, i) => (
                                   <Star key={i} className={`w-3.5 h-3.5 ${i < img.rating ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`} />
                                ))}
                            </div>
                        )}
                        {infoTexts.map(info => (
                            <div key={info.id} className="text-xs text-gray-600 truncate" title={`${info.name}: ${info.text}`}>
                               {info.text}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    let renderedContent;
    
    if (groupConfig && groupConfig.length > 0) {
        const groups: { groupKey: string, groupLabels: { fieldName: string, value: any }[], images: any[] }[] = [];
        let currentGroupKey = '';
        let currentGroup: any = null;

        displayImages.forEach(img => {
            let key = '';
            const labels: any[] = [];
            groupConfig.forEach(g => {
                const f = data.fields.find((f:any) => f.id === g.fieldId);
                const val = img.record[g.fieldId];
                key += g.fieldId + ':' + JSON.stringify(val) + '|';
                let displayVal = val;
                if (f && (f.type === 'singleSelect' || f.type === 'multiSelect') && val != null && val !== '') {
                    const valArray = Array.isArray(val) ? val : (typeof val === 'string' ? val.split(',').map(s=>s.trim()) : [val]);
                    const mapped = valArray.map(v => f.options?.find((o: any) => o.id === v)?.name || v);
                    displayVal = mapped.length === 1 && !Array.isArray(val) && f.type === 'singleSelect' ? mapped[0] : mapped.join(', ');
                }
                labels.push({ fieldName: f?.name || g.fieldId, value: displayVal });
            });
            
            if (key !== currentGroupKey || !currentGroup) {
                currentGroupKey = key;
                currentGroup = { groupKey: key, groupLabels: labels, images: [] };
                groups.push(currentGroup);
            }
            currentGroup.images.push(img);
        });

        renderedContent = (
             <div className="flex flex-col gap-6 w-full">
                 {groups.map((g, idx) => {
                     const isFolded = foldedGroups?.includes(g.groupKey);
                     return (
                     <div key={idx} className="flex flex-col gap-3 w-full">
                         <div 
                            className="flex items-center gap-2 text-sm font-medium text-gray-700 bg-gray-100/70 py-2 px-3 rounded-md border border-gray-200/60 shadow-sm self-start cursor-pointer hover:bg-gray-200/70 transition-colors"
                            onClick={() => {
                                const next = new Set(foldedGroups || []);
                                if (isFolded) next.delete(g.groupKey);
                                else next.add(g.groupKey);
                                onFoldedGroupsChange?.(Array.from(next));
                            }}
                         >
                             <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform ${isFolded ? '-rotate-90' : ''}`} />
                             {g.groupLabels.map((lbl, i) => (
                                 <span key={i} className="flex flex-row items-center">
                                     {i > 0 && <span className="mx-2 text-gray-400">/</span>}
                                     <span className="text-gray-500 mr-1">{lbl.fieldName}:</span>
                                     <span className="font-semibold text-gray-800">{lbl.value !== undefined && lbl.value !== null && lbl.value !== '' ? String(lbl.value) : (lang === 'en' ? '(Empty)' : '(空)')}</span>
                                 </span>
                             ))}
                             <span className="ml-2 px-1.5 py-0.5 rounded-full bg-gray-200 text-gray-600 text-xs">{g.images.length}</span>
                         </div>
                         {!isFolded && (
                             <div className="flex flex-wrap gap-4">
                                 {g.images.map((img, i) => renderImageCard(img, `${idx}-${i}`))}
                             </div>
                         )}
                     </div>
                 )})}
             </div>
        );
    } else {
        renderedContent = (
             <div className="flex flex-wrap gap-4">
                 {displayImages.map((img, idx) => renderImageCard(img, idx))}
             </div>
        );
    }

    return (
        <div className="flex flex-col h-full w-full bg-gray-50 overflow-hidden outline-none">
             <div className="flex flex-col p-4 border-b border-gray-200 bg-white gap-3 shrink-0 shadow-sm z-10 w-full">
                 <div className="flex items-center gap-4 flex-wrap">
                     <span className="text-sm font-medium text-gray-700">{lang === 'en' ? 'Filter:' : '筛选:'}</span>
                     <select className="border border-gray-300 rounded px-2 py-1 text-sm outline-none" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)}>
                         <option value="all">{lang === 'en' ? 'All Status' : '所有状态'}</option>
                         <option value="pending">{lang === 'en' ? 'Pending' : '待处理'}</option>
                         <option value="resolved">{lang === 'en' ? 'Resolved' : '已处理'}</option>
                         <option value="approved">{lang === 'en' ? 'Approved' : '审核通过'}</option>
                         <option value="unannotated">{lang === 'en' ? 'Unannotated' : '未批注'}</option>
                     </select>
                     <select className="border border-gray-300 rounded px-2 py-1 text-sm outline-none" value={ratingFilter} onChange={e => setRatingFilter(e.target.value as any)}>
                         <option value="all">{lang === 'en' ? 'All Ratings' : '所有评分'}</option>
                         <option value="5">5 {lang === 'en' ? 'Stars' : '星'}</option>
                         <option value="4">4 {lang === 'en' ? 'Stars' : '星'}</option>
                         <option value="3">3 {lang === 'en' ? 'Stars' : '星'}</option>
                         <option value="2">2 {lang === 'en' ? 'Stars' : '星'}</option>
                         <option value="1">1 {lang === 'en' ? 'Star' : '星'}</option>
                         <option value="0">{lang === 'en' ? 'Unrated' : '未评分'}</option>
                     </select>
                     <select className="border border-gray-300 rounded px-2 py-1 text-sm outline-none max-w-[150px] truncate" value={columnFilter} onChange={e => setColumnFilter(e.target.value)}>
                         <option value="all">{lang === 'en' ? 'All Columns' : '所有列'}</option>
                         {imageFields.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                     </select>
                     
                     <div className="w-px h-5 bg-gray-300 mx-2"></div>
                     
                     <span className="text-sm font-medium text-gray-700">{lang === 'en' ? 'Display:' : '显示:'}</span>
                     <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer">
                        <input type="checkbox" checked={showRating} onChange={(e) => setShowRating(e.target.checked)} className="rounded border-gray-300 cursor-pointer" />
                        {lang === 'en' ? 'Rating' : '评分'}
                     </label>
                     <div className="relative">
                        <button 
                            onClick={(e) => { e.stopPropagation(); setShowDisplayFieldsMenu(!showDisplayFieldsMenu); }} 
                            className="border border-gray-300 rounded px-2 py-1 text-sm outline-none bg-white min-w-[140px] text-left flex justify-between items-center"
                        >
                            {displayFieldIds.length === 0 ? (lang === 'en' ? 'No text' : '不显示文本') : `${displayFieldIds.length} ${lang === 'en' ? 'columns selected' : '列已选择'}`}
                            <ChevronDown className="w-3 h-3 ml-2 opacity-50" />
                        </button>
                        {showDisplayFieldsMenu && (
                            <>
                            <div className="fixed inset-0 z-40" onClick={() => setShowDisplayFieldsMenu(false)}></div>
                            <div className="absolute top-full left-0 mt-1 bg-white border border-gray-200 shadow-lg rounded py-1 z-50 w-56 max-h-64 overflow-y-auto">
                                {data.fields.map((f: any) => (
                                    <label key={f.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
                                        <input type="checkbox" className="rounded border-gray-300" checked={displayFieldIds.includes(f.id)} onChange={(e) => {
                                            if (e.target.checked) setDisplayFieldIds([...displayFieldIds, f.id]);
                                            else setDisplayFieldIds(displayFieldIds.filter(id => id !== f.id));
                                        }} />
                                        <span className="truncate">{f.name}</span>
                                    </label>
                                ))}
                            </div>
                            </>
                        )}
                     </div>

                     <div className="w-px h-5 bg-gray-300 mx-2"></div>

                     <span className="text-sm font-medium text-gray-700">{lang === 'en' ? 'Reference:' : '参考图:'}</span>
                     <div className="relative">
                         <button 
                             onClick={(e) => { e.stopPropagation(); setShowRefFieldsMenu(!showRefFieldsMenu); }} 
                             className="border border-gray-300 rounded px-2 py-1 text-sm outline-none bg-white min-w-[140px] text-left flex justify-between items-center"
                         >
                             {refFieldIds.length === 0 ? (lang === 'en' ? 'None' : '无') : `${refFieldIds.length} ${lang === 'en' ? 'columns selected' : '列已选择'}`}
                             <ChevronDown className="w-3 h-3 ml-2 opacity-50" />
                         </button>
                         {showRefFieldsMenu && (
                             <>
                             <div className="fixed inset-0 z-40" onClick={() => setShowRefFieldsMenu(false)}></div>
                             <div className="absolute top-full left-0 mt-1 bg-white border border-gray-200 shadow-lg rounded py-1 z-50 w-56 max-h-64 overflow-y-auto">
                                 {imageFields.map((f: any) => (
                                     <label key={f.id} className="flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
                                         <input type="checkbox" className="rounded border-gray-300" checked={refFieldIds.includes(f.id)} onChange={(e) => {
                                             if (e.target.checked) {
                                                 if (refFieldIds.length < 2) setRefFieldIds([...refFieldIds, f.id]);
                                                 else alert(lang === 'en' ? 'Max 2 reference columns' : '最多选择2列参考图');
                                             } else setRefFieldIds(refFieldIds.filter(id => id !== f.id));
                                         }} />
                                         <span className="truncate">{f.name}</span>
                                     </label>
                                 ))}
                             </div>
                             </>
                         )}
                     </div>
                     
                     <div className="ml-auto flex items-center gap-2">
                         <button type="button" onClick={() => void refreshVisibleImages()} disabled={refreshing}
                             aria-label={lang === 'en' ? 'Refresh visible images' : '刷新可视图片'}
                             title={lang === 'en' ? 'Refresh images currently visible in expanded groups; save Photoshop edits first' : '刷新当前屏幕内已展开的图片；请先在 Photoshop 中保存'}
                             className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-blue-600 focus-visible:outline focus-visible:outline-blue-500 disabled:opacity-50">
                             <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                         </button>
                         <span className="text-sm text-gray-500">{displayImages.length} {lang === 'en' ? 'images' : '张图片'}</span>
                     </div>
                 </div>
                 {reviewNotice && <div role="status" className="flex items-center gap-2 text-xs text-gray-600"><span>{reviewNotice}</span><button aria-label={lang === 'en' ? 'Dismiss message' : '关闭提示'} onClick={() => setReviewNotice('')} className="rounded p-1 hover:bg-gray-100"><X className="h-3 w-3" /></button></div>}
             </div>
             <div ref={reviewViewportRef} className="flex-1 overflow-y-auto p-4 content-start">
                 {renderedContent}
             </div>
        </div>
    );
}

const scrollCache = new Map<string, number>();

// v2.6.2: 普通文本 / 无正式媒体配置的智能文本可以把临时参考“固定”在当前列。
// 只写入 sessionStorage，不进入 GridData / Record / Field Config；关闭应用窗口后自动失效。
const TEMP_REFERENCE_PIN_STORAGE_PREFIX = 'hongs-large-text-temp-reference-pin:';

const getTemporaryReferencePinStorageKey = (tableId: string, fieldId: string) =>
  `${TEMP_REFERENCE_PIN_STORAGE_PREFIX}${tableId}:${fieldId}`;

const readTemporaryReferencePin = (storageKey?: string): string | null => {
  if (!storageKey || typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(storageKey) || null;
  } catch {
    return null;
  }
};

const writeTemporaryReferencePin = (storageKey: string | undefined, fieldId: string | null) => {
  if (!storageKey || typeof window === 'undefined') return;
  try {
    if (fieldId) window.sessionStorage.setItem(storageKey, fieldId);
    else window.sessionStorage.removeItem(storageKey);
  } catch {
    // sessionStorage 不可用时仅退化为当前大屏会话，不影响文本编辑。
  }
};

export function Grid({ tableId, locateCellRequest, onLocateCellResult, viewMode = 'grid', data, allRecords, searchQuery, searchMatches, activeSearchMatch, onUpdateRecord, onUpdateRecordsBatch, onPasteRecordsBatch, onDeleteRecords, onAddRecord, onInsertRecords, onAddField, onInsertField, onDuplicateField, onFreezeColumn, onIndividualFreezeColumn, onDeleteField, onRenameField, onChangeFieldType, onReorderFields, onReorderRecords, onResizeCol, onUpdateField, onSortField, onFilterField, sortConfig, filterConfig, groupConfig, rowHeight, modelSettings, lang = 'zh', username, onUpdateGlobalAttachment, gallerySettings, onGallerySettingsChange, foldedGroups, onFoldedGroupsChange, onUpdateCellLinks, onRegisterAgentGenerationApi }: GridProps) {
  const searchMatchSet = useMemo(() => new Set(searchMatches?.map(m => `${m.recordId}-${m.fieldId}`) || []), [searchMatches]);
  const visibleFields = useMemo(() => data.fields.filter(f => !f.hidden), [data.fields]);
  const globalAttachmentPropsMap = useMemo(() => {
     const map = new Map<string, AttachmentReviewProps>();
     const sourceRecords = allRecords?.length ? allRecords : data.records;
     
     sourceRecords.forEach((rec) => {
         data.fields.forEach((f) => {
             if (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo') {
                 const val = rec[f.id];
                 if (val) {
                     const items = normalizeAttachmentItems(val);
                     items.forEach(item => {
                         if(item.layer) return;
                         const key = normalizeAttachmentKey(item.url);
                         if (key) {
                             const existing = map.get(key);
                             map.set(key, mergeReviewProps(existing, item));
                         }
                     });
                 }
             }
         });
     });
     return map;
  }, [allRecords, data.records, data.fields]);
  const [activeCell, setActiveCell] = useState<{ recordId: string; fieldId: string } | null>(null);
  const [largeTextOpenRequest, setLargeTextOpenRequest] = useState<{ recordId: string; fieldId: string; temporaryReferenceFieldId?: string | null } | null>(null);
  const [forceEdit, setForceEdit] = useState(false);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());
  const [lastSelectedRowIndex, setLastSelectedRowIndex] = useState<number | null>(null);
  const [selectedColIds, setSelectedColIds] = useState<Set<string>>(new Set());
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const visibleRowsInfo = React.useMemo(() => {
      const indices: number[] = [];
      const cacheMap = new Map<number, { isRowHidden: boolean, headersAdded: number, size: number }>();
      
      let sizeBase = 33;
      if (rowHeight === 'medium') sizeBase = 57;
      if (rowHeight === 'tall') sizeBase = 81;
      if (rowHeight === 'extra') sizeBase = 121;
      
      for (let index = 0; index < data.records.length; index++) {
          let isRowHidden = false;
          let hiddenByLevel = -1;
          let headersAdded = 0;

          if (groupConfig && groupConfig.length > 0) {
              const record = data.records[index];
              let changedLevel = -1;
              for (let level = 0; level < groupConfig.length; level++) {
                  const fieldId = groupConfig[level].fieldId;
                  const prevRecord = index > 0 ? data.records[index - 1] : null;
                  let val1 = prevRecord ? JSON.stringify(prevRecord[fieldId]) : null;
                  let val2 = JSON.stringify(record[fieldId]);
                  
                  if (changedLevel !== -1 || val1 !== val2) {
                      if (changedLevel === -1) changedLevel = level;
                  }

                  let key = '';
                  for (let i = 0; i <= level; i++) {
                      key += String(groupConfig[i].fieldId) + ':' + JSON.stringify(record[groupConfig[i].fieldId]) + '|';
                  }

                  if (changedLevel !== -1 && changedLevel <= level) {
                      if (hiddenByLevel === -1 || level <= hiddenByLevel) {
                          headersAdded += 1;
                      }
                  }

                  if (foldedGroups?.includes(key)) {
                      isRowHidden = true;
                      if (hiddenByLevel === -1) hiddenByLevel = level;
                  }
              }
          }
          
          if (!(isRowHidden && headersAdded === 0)) {
              indices.push(index);
              cacheMap.set(index, { isRowHidden, headersAdded, size: (isRowHidden ? 0 : sizeBase) + headersAdded * 36 });
          }
      }
      return { indices, cacheMap, sizeBase };
  }, [groupConfig, data.records, rowHeight, foldedGroups]);

  const estimateSize = React.useCallback((virtualIndex: number) => {
      const index = visibleRowsInfo.indices[virtualIndex];
      const info = visibleRowsInfo.cacheMap.get(index);
      return info ? info.size : visibleRowsInfo.sizeBase;
  }, [visibleRowsInfo]);

  const rowVirtualizer = useVirtualizer({
    count: visibleRowsInfo.indices.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize,
    overscan: 5
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom = virtualItems.length > 0 ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end : 0;

  const currentScrollKey = `${tableId}_${viewMode}`;
  const isRestoringScroll = useRef(false);
  const ignoreScrollUntil = useRef(0);
  const handledLocateRequestRef = useRef<number | null>(null);

  useEffect(() => {
    const request = locateCellRequest;
    if (!request) return;
    if (handledLocateRequestRef.current === request.requestId) return;
    handledLocateRequestRef.current = request.requestId;

    const recordIndex = data.records.findIndex(record => record.id === request.recordId);
    const fieldIndex = data.fields.findIndex(field => field.id === request.fieldId);

    if (recordIndex < 0 || fieldIndex < 0) {
      onLocateCellResult?.({ status: 'not-found' });
      return;
    }

    const virtualRowIndex = visibleRowsInfo.indices.findIndex(dataIndex => dataIndex === recordIndex);

    if (virtualRowIndex < 0) {
      onLocateCellResult?.({ status: 'hidden' });
      return;
    }

    rowVirtualizer.scrollToIndex(virtualRowIndex, { align: 'center' });

    let frameOne = 0;
    let frameTwo = 0;

    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(() => {
        const cellId = `cell-${request.recordId}-${request.fieldId}`;
        const element = document.getElementById(cellId);
        
        if (!element) {
          onLocateCellResult?.({ status: 'not-found' });
          return;
        }

        element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        setActiveCell({ recordId: request.recordId, fieldId: request.fieldId });

        if (typeof (element as HTMLElement).focus === 'function') {
          (element as HTMLElement).focus({ preventScroll: true });
        }

        onLocateCellResult?.({ status: 'success' });
      });
    });

    return () => {
      if (frameOne) window.cancelAnimationFrame(frameOne);
      if (frameTwo) window.cancelAnimationFrame(frameTwo);
    };
  }, [locateCellRequest?.requestId, data.records, data.fields, visibleRowsInfo.indices, rowVirtualizer, onLocateCellResult]);

  // Restore scroll position when table changes
  useLayoutEffect(() => {
     isRestoringScroll.current = true;
     if (scrollContainerRef.current) {
         // Using setTimeout to ensure the DOM is fully painted (like large gallery images)
         setTimeout(() => {
            if (scrollContainerRef.current) {
                isRestoringScroll.current = true;
                scrollContainerRef.current.scrollTop = scrollCache.get(currentScrollKey) || 0;
                // Ignore scroll events for next 50ms (debouncing browser auto-scroll clamp)
                ignoreScrollUntil.current = Date.now() + 50;
                setTimeout(() => { isRestoringScroll.current = false; }, 50);
            }
         }, 10);
     }
  }, [tableId, viewMode, currentScrollKey]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
     if (isRestoringScroll.current || Date.now() < ignoreScrollUntil.current) return;
     scrollCache.set(currentScrollKey, e.currentTarget.scrollTop);
  };
  const [contextMenuState, setContextMenuState] = useState<{ x: number, y: number, recordId?: string } | null>(null);
  const [colContextMenuState, setColContextMenuState] = useState<{ x: number, y: number, fieldId?: string } | null>(null);
  const [cellContextMenuState, setCellContextMenuState] = useState<{ x: number, y: number, layerId?: string } | null>(null);
  const [insertRowCount, setInsertRowCount] = useState(1);
  const [showColColorMenu, setShowColColorMenu] = useState(false);
  const [copiedFieldAttrStr, setCopiedFieldAttrStr] = useState<string | null>(() => localStorage.getItem('copiedFieldAttr'));
  const [insertColCount, setInsertColCount] = useState(1);
  const [showClearAnnotationsConfirm, setShowClearAnnotationsConfirm] = useState(false);
  const [showBatchDownloadDialog, setShowBatchDownloadDialog] = useState<Set<string> | null>(null);
  const [cutBox, setCutBox] = useState<{ minR: number, maxR: number, minC: number, maxC: number; cutId: string; cells: { recordId: string; fieldId: string; r: number; c: number; value: any }[] } | null>(null);
  
  const [draggedColId, setDraggedColId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);
  
  const [draggedRowId, setDraggedRowId] = useState<string | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null);

  const [previewImageState, setPreviewImageState] = useState<{ items: any[], currentIndex: number, sourceRecordId?:string, sourceFieldId?:string, sourceViewMode: 'table' | 'gallery', onUpdate?: (newItems: any[]) => void } | null>(null);

  const setPreviewImage = (path: string | null, allItems: any[] = [], onUpdate?: (newItems: any[]) => void, sourceRecordId?: string, preferredIndex?: number, sourceFieldId?: string) => {
      if (!path) { setPreviewImageState(null); return; }
      if (allItems.length === 0) allItems = [{ url: path }];
      const sourceItems = allItems;
      const isMedia = (item: any) => !isNetworkJobCellItem(item) && !!(typeof item === 'string' ? item : item?.url);
      const pendingItems = sourceItems.filter(item => !isMedia(item));
      if (preferredIndex !== undefined) preferredIndex = sourceItems.slice(0, preferredIndex).filter(isMedia).length;
      allItems = sourceItems.filter(isMedia);
      if (allItems.length === 0) return;
      if (onUpdate && pendingItems.length) {
        const update = onUpdate;
        onUpdate = items => update([...items, ...pendingItems]);
      }
      
      const defaultSettings = gallerySettings || gallerySettingsCache.get(tableId) || { refFieldIds: [] };
      const refFieldIds = defaultSettings.refFieldIds || [];

      let currentRecord: any = null;
      const sourceRecords = allRecords?.length ? allRecords : data.records;
      if (sourceRecordId) {
         currentRecord = sourceRecords.find((r: any) => r.id === sourceRecordId);
      }
      
      let parsedItems = allItems.map(raw => {
          const sourceItem = typeof raw === 'string' ? { url: raw } : raw;
          const baseItem = stripPreviewOnlyProps(sourceItem);
          const itemUrl = baseItem.url;
          const mappedUrl = fullImageBlobCache.get(itemUrl) || toLocalPreviewUrl(itemUrl);
          
          let rec = currentRecord || (sourceItem.reviewOrigin && sourceRecords.find((r:any)=>r.id===sourceItem.reviewOrigin.rowId));
          if (!rec) {
              for (const r of sourceRecords) {
                  let found = false;
                  for (const f of data.fields) {
                      if (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo') {
                          const val = r[f.id];
                          if (val) {
                              const items = normalizeAttachmentItems(val);
                              for (const item of items) {
                                  if (item.url && (item.url === itemUrl || item.url.replace(/\\/g, '/') === itemUrl.replace(/\\/g, '/'))) {
                                      found = true;
                                      break;
                                  }
                              }
                          }
                      }
                  }
                  if (found) { rec = r; break; }
              }
          }
          
          const refCells: string[][] = [];
          if (rec && refFieldIds.length > 0) {
              refFieldIds.forEach((id: string) => {
                   const val = rec[id];
                   if (val) {
                       const items = works(normalizeAttachmentItems(val));
                       if (items.length > 0) {
                           const urlsObj = items.map(it => {
                               const u = it.url;
                               if (u) return fullImageBlobCache.get(u) || toLocalPreviewUrl(u);
                               return '';
                           }).filter(Boolean);
                           if (urlsObj.length > 0) {
                               refCells.push(urlsObj as any);
                           }
                       }
                   }
              });
          }
          
          return {
              ...baseItem,
              mappedUrl,
              refCells
          };
      });
      const clickedKey = normalizeAttachmentKey(path || '');
      const matchedIndex = parsedItems.findIndex((item: any) => {
        return (
          normalizeAttachmentKey(item.url) === clickedKey ||
          normalizeAttachmentKey(item.mappedUrl) === clickedKey
        );
      });
      const hasValidPreferredIndex = Number.isInteger(preferredIndex) && Number(preferredIndex) >= 0 && Number(preferredIndex) < parsedItems.length;
      const currentIndex = hasValidPreferredIndex ? Number(preferredIndex) : (matchedIndex >= 0 ? matchedIndex : 0);
      setPreviewImageState({ items: parsedItems, currentIndex, sourceRecordId, sourceFieldId, sourceViewMode: viewMode, onUpdate });
  };

  const handlePreviewPrev = () => {
      if (!previewImageState) return;
      setPreviewImageState(prev => prev ? { ...prev, currentIndex: stepWork(prev.items,prev.currentIndex,-1) } : null);
  };

  const handlePreviewNext = () => {
      if (!previewImageState) return;
      setPreviewImageState(prev => prev ? { ...prev, currentIndex: stepWork(prev.items,prev.currentIndex,1) } : null);
  };

  const [extraSelectedCells, setExtraSelectedCells] = useState<{ r: number, c: number }[]>([]);
  const [smartCropPresets, setSmartCropPresets] = useState<SmartCropPreset[]>([]);
  const [smartCropBusy, setSmartCropBusy] = useState(false);
  const [smartCropStatus, setSmartCropStatus] = useState<{ kind: 'running' | 'success' | 'error'; message: string } | null>(null);
  const smartCropStatusTimerRef = useRef<number | null>(null);
  const latestSmartCropRecordsRef = useRef(allRecords || data.records);
  latestSmartCropRecordsRef.current = allRecords || data.records;

  const showSmartCropStatus = (kind: 'running' | 'success' | 'error', message: string, autoClose = false) => {
    if (smartCropStatusTimerRef.current !== null) window.clearTimeout(smartCropStatusTimerRef.current);
    setSmartCropStatus({ kind, message });
    if (autoClose) {
      smartCropStatusTimerRef.current = window.setTimeout(() => {
        setSmartCropStatus(null);
        smartCropStatusTimerRef.current = null;
      }, kind === 'error' ? 7000 : 4000);
    }
  };

  useEffect(() => {
    let cancelled = false;
    listSmartCropPresets()
      .then(value => { if (!cancelled) setSmartCropPresets(value); })
      .catch(error => console.error('Smart crop presets failed to load:', error));
    return () => { cancelled = true; };
  }, []);

  useEffect(() => () => {
    if (smartCropStatusTimerRef.current !== null) window.clearTimeout(smartCropStatusTimerRef.current);
  }, []);


  const [selectionStart, setSelectionStart] = useState<{ r: number, c: number } | null>(null);
  const [selectionEnd, setSelectionEnd] = useState<{ r: number, c: number } | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  
  const getSelectionBox = () => {
    if (!selectionStart || !selectionEnd) return null;
    return {
      minR: Math.min(selectionStart.r, selectionEnd.r),
      maxR: Math.max(selectionStart.r, selectionEnd.r),
      minC: Math.min(selectionStart.c, selectionEnd.c),
      maxC: Math.max(selectionStart.c, selectionEnd.c)
    };
  };

  const selectionBox = getSelectionBox();

  const collectSmartCropTargets = (cells: Array<{ r: number; c: number }>): SmartCropTarget[] => {
    const targets: SmartCropTarget[] = [];
    const seen = new Set<string>();
    for (const cell of cells) {
      const record = data.records[cell.r];
      const field = visibleFields[cell.c];
      if (!record || !field || !['attachment', 'aiImage'].includes(field.type)) continue;
      const items = normalizeSmartCropItems(record[field.id]);
      const collapsed=new Set(works(items));
      items.forEach((item, index) => {
        if(cells.length===1&&cellContextMenuState?.layerId ? item.layer?.id!==cellContextMenuState.layerId : !collapsed.has(item))return;
        const key = `${record.id}\u0000${field.id}\u0000${index}`;
        if (!seen.has(key) && isSmartCropImageItem(item)) {
          seen.add(key);
          targets.push({ rowId: record.id, fieldId: field.id, index, item });
        }
      });
    }
    return targets;
  };

  const resolveAgentSmartCropTargets = (params: any) => {
    if (params?.tableId && params.tableId !== tableId) {
      throw new SmartCropActionError('TABLE_NOT_FOUND', `Smart crop runtime is mounted for ${tableId}, not ${params.tableId}`, { tableId: params.tableId });
    }
    const resolution = resolveSmartCropTargets(latestSmartCropRecordsRef.current, data.fields, params || {});
    if (!resolution.targets.length) {
      throw new SmartCropActionError('NO_VALID_TARGETS', '没有可执行智能裁切的有效图片目标', { skipped: resolution.skipped });
    }
    return resolution;
  };

  const previewAgentSmartCrop = async (params: any) => {
    const resolution = resolveAgentSmartCropTargets(params);
    const targets = resolution.targets;
    const result = await solveSmartCropTargets(targets, String(params?.presetId || ''), undefined, params?.overrides);
    const constraintContract = smartCropConstraintContract(result.preset);
    return {
      preset: result.preset,
      overrides: result.overrides,
      constraintContract,
      total: result.total,
      requestedTotal: resolution.requestedTotal,
      skipped: resolution.skipped,
      ready: result.changes.map(change => ({
        rowId: change.rowId,
        fieldId: change.fieldId,
        index: change.index,
        effectiveAspect: change.cropData?.smartCrop?.effectiveAspect,
        aspectMode: change.cropData?.smartCrop?.aspectMode,
        warnings: [...constraintContract.warnings, ...change.warnings],
        ...smartCropPreviewEvidence(change)
      })),
      failed: result.failures.map(failure => ({ rowId: failure.rowId, fieldId: failure.fieldId, index: failure.index, code: failure.code, error: failure.error, details: failure.details }))
    };
  };

  const applyAgentSmartCrop = async (params: any) => {
    const resolution = resolveAgentSmartCropTargets(params);
    const targets = resolution.targets;
    const result = await solveSmartCropTargets(targets, String(params?.presetId || ''), undefined, params?.overrides);
    const constraintContract = smartCropConstraintContract(result.preset);
    return {
      preset: result.preset,
      overrides: result.overrides,
      constraintContract,
      total: result.total,
      requestedTotal: resolution.requestedTotal,
      skipped: resolution.skipped,
      applied: result.changes.length,
      appliedItems: result.changes.map(change => ({
        rowId: change.rowId,
        fieldId: change.fieldId,
        index: change.index,
        effectiveAspect: change.cropData?.smartCrop?.effectiveAspect,
        aspectMode: change.cropData?.smartCrop?.aspectMode,
        warnings: change.warnings,
        ...smartCropPreviewEvidence(change)
      })),
      failed: result.failures.map(failure => ({ rowId: failure.rowId, fieldId: failure.fieldId, index: failure.index, code: failure.code, error: failure.error, details: failure.details })),
      mediaPatches: createSmartCropMediaPatches(result.changes)
    };
  };

  const applySmartCropToCells = async (cells: Array<{ r: number; c: number }>, presetId: string) => {
    const targets = collectSmartCropTargets(cells);
    setCellContextMenuState(null);
    if (!targets.length) {
      showSmartCropStatus('error', '所选单元格中没有可裁切的位图附件', true);
      return;
    }
    setSmartCropBusy(true);
    showSmartCropStatus('running', `正在识别人像并计算裁切… 0/${targets.length}`);
    try {
      const result = await solveSmartCropTargets(targets, presetId, progress => {
        const prefix = progress.status === 'processing' ? '正在识别人像并计算裁切' : '正在写入裁切结果';
        showSmartCropStatus('running', `${prefix}… ${progress.completed}/${progress.total}`);
      });
      const writeback = applySmartCropMediaPatches(createSmartCropMediaPatches(result.changes), latestSmartCropRecordsRef.current);
      const updates = writeback.updates;
      if (updates.length && onUpdateRecordsBatch) {
        onUpdateRecordsBatch(updates);
      }
      if (result.changes.length === 0 || writeback.applied === 0) {
        const firstFailure = result.failures[0];
        const reason = writeback.skipped[0]?.error || (firstFailure?.code === 'ANCHOR_ORDER_CONFLICT'
          ? '人物为坐姿、弯腿或横卧，身体锚点顺序无法可靠判断；已保留原裁切，请人工复核'
          : firstFailure?.error || '没有生成可用裁切结果');
        showSmartCropStatus('error', `智能裁切未完成：${reason}`, true);
      } else if (result.failures.length || writeback.skipped.length) {
        const firstFailure = result.failures[0];
        const reason = writeback.skipped[0]?.error || (firstFailure?.code === 'ANCHOR_ORDER_CONFLICT'
          ? '部分图片为坐姿、弯腿或横卧，身体锚点顺序无法可靠判断，原裁切已保留'
          : firstFailure?.error);
        showSmartCropStatus('error', `已裁切 ${writeback.applied}/${result.total}；跳过原因：${reason}`, true);
      } else {
        showSmartCropStatus('success', `智能裁切完成：已更新 ${result.changes.length} 张图片`, true);
      }
    } catch (error: any) {
      showSmartCropStatus('error', `智能裁切失败：${error?.message || String(error)}`, true);
    } finally {
      setSmartCropBusy(false);
    }
  };

  const gridStateRef = useRef({ selectionStart, selectionEnd, isSelecting, selectionBox, extraSelectedCells });
  useEffect(() => {
     gridStateRef.current = { selectionStart, selectionEnd, isSelecting, selectionBox, extraSelectedCells };
  });

  useEffect(() => {
    const handleMouseUp = () => setIsSelecting(false);
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  useEffect(() => {
    if (activeSearchMatch) {
       const el = document.getElementById(`cell-${activeSearchMatch.recordId}-${activeSearchMatch.fieldId}`);
       if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
       }
    }
  }, [activeSearchMatch]);

  useEffect(() => {
    const w = window as any;
    if (!w.electronAPI?.listNetworkJobs) return;
    
    if (!data.records.some(record => data.fields.some(field => {
      const value = record[field.id];
      return (Array.isArray(value) ? value : [value]).some(isNetworkJobCellItem);
    }))) return;
    let cancelled = false;
    w.electronAPI.listNetworkJobs().then((jobs: any[]) => {
      if (cancelled) return;
      jobs.forEach(updateFlowWaiting);
      const updates = reconcileNetworkJobCells(data.records, data.fields, jobs, normalizeLocalPathForStorage, tableId);
      if (updates.length && onUpdateRecordsBatch) onUpdateRecordsBatch(updates);
    }).catch((err: any) => console.error("Reconciliation error:", err));
    return () => { cancelled = true; };
  }, [tableId, data.records, data.fields, onUpdateRecordsBatch]);

  useEffect(() => {
    const w = window as any;
    if (!w.electronAPI?.onNetworkJobUpdated) {
        return;
    }

    const unsubscribe = w.electronAPI.onNetworkJobUpdated((job: any) => {
        updateFlowWaiting(job);
        if (job.tableId === tableId && (job.phase === 'completed' || job.phase === 'failed' || job.phase === 'cancelled')) {
            const record = data.records.find(r => r.id === job.recordId);
            if (record) {
                const existingVals = Array.isArray(record[job.fieldId]) ? record[job.fieldId] : (record[job.fieldId] ? [record[job.fieldId]] : []);
                if(job.provider==='flow' && (job.flowNeedsReview || !data.fields.some(f=>f.id===job.fieldId) ||
                    !existingVals.some(v=>v?.type==='networkJob' && v.jobId===job.localJobId))) return;
                if (job.phase === 'completed' && job.localPath) {
                    const newVals = existingVals.filter(v => !(v && v.type === 'networkJob' && v.jobId === job.localJobId));
                    const storedPath = normalizeLocalPathForStorage(job.localPath);
                    const targetKey = normalizeAttachmentKey(storedPath);
                    
                    const alreadyExists = newVals.some(value => {
                        const itemUrl = typeof value === 'string' ? value : value?.url;
                        return normalizeAttachmentKey(itemUrl) === targetKey;
                    });
                    
                    if (storedPath && !alreadyExists) {
                        newVals.push(...jobItems(job,normalizeLocalPathForStorage));
                        onUpdateRecord(job.recordId, job.fieldId, newVals);
                    } else if (newVals.length !== existingVals.length) { // still need to save if we removed the networkJob marker
                        onUpdateRecord(job.recordId, job.fieldId, newVals);
                    }
                } else if (job.phase === 'failed' || job.phase === 'cancelled') {
                    const newVals = existingVals.filter(v => !(v && v.type === 'networkJob' && v.jobId === job.localJobId));
                    if (newVals.length !== existingVals.length) {
                        onUpdateRecord(job.recordId, job.fieldId, newVals);
                    }
                }
            }
        }
    });

    return () => {
        if (typeof unsubscribe === 'function') {
            unsubscribe();
        }
    };
  }, [data.records, tableId, onUpdateRecord]);

  useEffect(() => {
    const isNativeEditableTarget = (target: EventTarget | null) => {
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
      if (target instanceof HTMLElement) {
        if (target.isContentEditable) return true;
        if (target.closest('[contenteditable="true"]')) return true;
      }
      return false;
    };

    const handleCopy = (e: ClipboardEvent, isCut = false) => {
      // Allow natural copy inside inputs
      if (isNativeEditableTarget(e.target)) return;
      if (!selectionBox && extraSelectedCells.length === 0) return;
      
      const allSelectedCells = new Set<string>();
      if (selectionBox) {
         for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
            for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
               allSelectedCells.add(`${r},${c}`);
            }
         }
      }
      extraSelectedCells.forEach(cell => allSelectedCells.add(`${cell.r},${cell.c}`));
      const selectedArr = Array.from(allSelectedCells).map(s => { const [r, c] = s.split(','); return { r: parseInt(r), c: parseInt(c) }; });
      if (selectedArr.length === 0) return;

      const minR = Math.min(...selectedArr.map(x => x.r));
      const maxR = Math.max(...selectedArr.map(x => x.r));
      const minC = Math.min(...selectedArr.map(x => x.c));
      const maxC = Math.max(...selectedArr.map(x => x.c));

      const rows: string[] = [];
      const rawRows: any[][] = [];
      const selectedMask: boolean[][] = [];
      const cutId = isCut ? `${Date.now()}-${Math.random()}` : undefined;
      const sourceCells: { recordId: string; fieldId: string; r: number; c: number; value: any }[] = [];
      
      for (let r = minR; r <= maxR; r++) {
          const colVals: string[] = [];
          const rawColVals: any[] = [];
          const mask: boolean[] = [];
          for (let c = minC; c <= maxC; c++) {
              mask.push(allSelectedCells.has(`${r},${c}`));
              if (allSelectedCells.has(`${r},${c}`)) {
                  const record = data.records[r];
                  const field = visibleFields[c];
                  let val = record[field.id];
                  // Keep the exact original cell value in the internal table clipboard.
                  // This is the proven v2.5.10 image-copy behavior: cropData survives unchanged.
                  // Audio/video trimData now follows the exact same rule automatically.
                  rawColVals.push(val);
                  sourceCells.push({ recordId: record.id, fieldId: field.id, r: r - minR, c: c - minC, value: val });

                  if (field.type === 'attachment' || field.type === 'aiImage' || field.type === 'aiVideo') {
                     if (Array.isArray(val)) {
                       val = val.map((a: any) => a?.url || a).join(',');
                     } else if (typeof val === 'string') {
                       val = val;
                     } else if (val && typeof val === 'object') {
                       val = val.url || '';
                     } else {
                       val = '';
                     }
                  }

                  if (field.type === 'singleSelect' || field.type === 'multiSelect') {
                     if (val) {
                       const valArray = Array.isArray(val) ? val : (typeof val === 'string' ? val.split(',').map(s=>s.trim()) : [val]);
                       val = valArray.map(v => field.options?.find((o:any) => o.id === v)?.name || v).join(', ');
                     }
                  } else if (typeof val === 'object' && val !== null) {
                     val = JSON.stringify(val);
                  }
                  colVals.push(encodeTSV(String(val ?? '')));
              } else {
                  colVals.push('');
                  rawColVals.push(null);
              }
          }
          rows.push(colVals.join('\t'));
          rawRows.push(rawColVals);
          selectedMask.push(mask);
      }

      e.clipboardData?.setData('text/plain', rows.join('\n'));
      e.clipboardData?.setData('application/x-bitable-copy', JSON.stringify({ rawRows, selectedMask, cutId }));
      e.preventDefault();
      setCutBox(isCut ? { minR, maxR, minC, maxC, cutId: cutId!, cells: JSON.parse(JSON.stringify(sourceCells)) } : null);
    };

    const handlePaste = async (e: ClipboardEvent) => {
      if (isNativeEditableTarget(e.target)) return;
      if (!selectionStart) return;
      
      e.preventDefault();
      
      let rows: any[][] = [];
      let isRaw = false;
      let pastedCutId: string | undefined;
      let selectedMask: boolean[][] | undefined;
      
      const customDataStr = e.clipboardData?.getData('application/x-bitable-copy');
      if (customDataStr) {
          try {
              const parsed = JSON.parse(customDataStr);
              if (parsed && parsed.rawRows) {
                  rows = parsed.rawRows;
                  isRaw = true;
                  pastedCutId = parsed.cutId;
                  selectedMask = parsed.selectedMask;
              }
          } catch (err) {}
      }

      // A thumbnail-level Copy keeps text/plain as the path for other software, but the table
      // restores review/audio-video metadata without image cropData. Cell copies retain everything.
      let singleMediaPasteItem: any | null = null;
      let copiedGroup: any[] | undefined;
      const plainClipboardText = e.clipboardData?.getData('text/plain') || '';
      if (!isRaw && plainClipboardText) {
          const customMediaStr = e.clipboardData?.getData(INTERNAL_MEDIA_CLIPBOARD_TYPE)
            || e.clipboardData?.getData('application/x-hongs-media-item');
          if (customMediaStr) {
              try {
                  const parsed = JSON.parse(customMediaStr);
                  if (parsed?.item && normalizeLocalPathForStorage(parsed.plainText) === normalizeLocalPathForStorage(plainClipboardText.trim())) {
                      singleMediaPasteItem = clonePersistableMediaItem(parsed.item);
                      // Only an in-app copy can authorize creating a new cover on paste.
                      if (parsed.copiedAt === internalMediaClipboardPayload?.copiedAt &&
                          parsed.plainText === internalMediaClipboardPayload?.plainText) {
                        copiedGroup = internalMediaClipboardPayload?.groupItems;
                      }
                  }
              } catch {}
          }

          if (!singleMediaPasteItem && internalMediaClipboardPayload) {
              const clipboardPath = normalizeLocalPathForStorage(plainClipboardText.trim());
              const rememberedPath = normalizeLocalPathForStorage(internalMediaClipboardPayload.plainText);
              if (clipboardPath && clipboardPath === rememberedPath) {
                  singleMediaPasteItem = clonePersistableMediaItem(internalMediaClipboardPayload.item);
                  copiedGroup = internalMediaClipboardPayload.groupItems;
              }
          }
      }
      
      if (!isRaw) {
          if (!plainClipboardText) return;
          rows = parseTSV(plainClipboardText);
      }
      
      if (rows.length === 0) return;

      const allSelectedCells = new Set<string>();
      if (selectionBox) {
         for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
            for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
               allSelectedCells.add(`${r},${c}`);
            }
         }
      }
      extraSelectedCells.forEach(cell => allSelectedCells.add(`${cell.r},${cell.c}`));
      const selectedArr = Array.from(allSelectedCells).map(s => { const [r, c] = s.split(','); return { r: parseInt(r), c: parseInt(c) }; });
      if (selectedArr.length === 0) return;

      const minR = Math.min(...selectedArr.map(x => x.r));
      const minC = Math.min(...selectedArr.map(x => x.c));

      const pasteCells: { rIdx: number, cIdx: number, val: any, sourceR: number, sourceC: number }[] = [];
      let newRecords: any[] = [];
      let neededRows = 0;

      if (selectedArr.length > 1) {
          // Map to multiple selected cells with tiling relative to minR, minC
          for (const { r, c } of selectedArr) {
             const val = rows[(r - minR) % rows.length]?.[(c - minC) % (rows[0]?.length || 1)];
             const sourceR = (r - minR) % rows.length;
             const sourceC = (c - minC) % (rows[0]?.length || 1);
             if (selectedMask?.[sourceR]?.[sourceC] === false) continue;
             pasteCells.push({ rIdx: r, cIdx: c, val, sourceR, sourceC });
          }
      } else {
          neededRows = Math.max(0, minR + rows.length - data.records.length);
          if (neededRows > 0) {
              newRecords = Array.from({ length: neededRows }, (_, i) => ({ id: `rec_${Date.now()}_${i}` }));
          }
          
          // Map to a block expanding right and down
          for (let i = 0; i < rows.length; i++) {
             const rIdx = minR + i;
             for (let j = 0; j < rows[i].length; j++) {
                const cIdx = minC + j;
                if (cIdx >= visibleFields.length) break;
                if (selectedMask?.[i]?.[j] === false) continue;
                pasteCells.push({ rIdx, cIdx, val: rows[i][j], sourceR: i, sourceC: j });
             }
          }
      }

      const allRecords = [...data.records, ...newRecords];
      const batchUpdates = [];

      const pastedSources = new Set<string>();
      for (const pasteCell of pasteCells) {
          const { rIdx, cIdx, val: rawVal, sourceR, sourceC } = pasteCell;
          if (rawVal === undefined) continue;
          
          const record = allRecords[rIdx];
          if (!record) continue; // safety check
          
          const field = visibleFields[cIdx];
          if (!field) continue;
          let val = rawVal;
          
          if (field.type === 'attachment' || field.type === 'aiImage' || field.type === 'aiVideo') {
                if (isRaw) {
                   const items = Array.isArray(rawVal) ? (!rawVal.some((v:any)=>v?.layer) || (cutBox && pastedCutId===cutBox.cutId) ? rawVal : cloneCellLayers(rawVal)) : normalizeAttachmentItems(rawVal);
                   val = items.flatMap(item => isNetworkJobCellItem(item) ? [item] : normalizeAttachmentItems([item]).map(media =>
                     hydrateReviewProps(media, globalAttachmentPropsMap)
                   ));
               } else {
                   let pathToAdd = val || '';
                   if (typeof pathToAdd === 'string' && pathToAdd) {
                      const existingArr = normalizeAttachmentItems(record[field.id]);
                      const normalizedPastedPath = normalizeLocalPathForStorage(pathToAdd.trim());
                      const canUseSingleMediaPayload = !!singleMediaPasteItem
                        && normalizeLocalPathForStorage(singleMediaPasteItem.url) === normalizedPastedPath
                        && rows.length === 1
                        && (rows[0]?.length || 0) === 1;
                      // New occurrence IDs prevent collisions when pasting twice in the same cell.
                      const groupCopy = canUseSingleMediaPayload && copiedGroup && field.type !== 'aiVideo'
                        ? cloneCellLayers(structuredClone(copiedGroup)) : undefined;
                      const pastedItems = canUseSingleMediaPayload
                        ? [hydrateReviewProps(clonePersistableMediaItem(singleMediaPasteItem), globalAttachmentPropsMap)]
                        : normalizeAttachmentItems(pathToAdd).map(item => 
                            hydrateReviewProps(item, globalAttachmentPropsMap)
                          );
                      val = [...existingArr, ...(groupCopy || pastedItems)];
                   } else {
                      val = pathToAdd;
                   }
               }
          } else if (field.type === 'number') {
             val = val === '' || val == null ? null : Number(val);
          } else if (field.type === 'checkbox') {
             val = val === true || val === 1 || val === 'true' || val === '1';
          } else if (!isRaw && field.type === 'singleSelect') {
             if (val && typeof val === 'string') {
                 const match = field.options?.find(o => o.name === val.trim() || o.id === val.trim());
                 val = match ? match.id : val;
             }
          } else if (!isRaw && field.type === 'multiSelect') {
             if (val && typeof val === 'string') {
                 const parts = val.split(',').map((s: string) => s.trim());
                 val = parts.map((part: string) => {
                     const match = field.options?.find(o => o.name === part || o.id === part);
                     return match ? match.id : part;
                 });
             } else {
                 val = [];
             }
          }
          batchUpdates.push({ recordId: record.id, fieldId: field.id, value: val });
          pastedSources.add(`${sourceR},${sourceC}`);
      }

      if (cutBox && pastedCutId === cutBox.cutId) {
         for (const cell of cutBox.cells) {
           // Only clear sources that were pasted, and never clear a destination in an overlapping move.
           if (!pastedSources.has(`${cell.r},${cell.c}`)) continue;
           if (batchUpdates.some(update => update.recordId === cell.recordId && update.fieldId === cell.fieldId)) continue;
           const source = data.records.find(record => record.id === cell.recordId);
           const field = data.fields.find(field => field.id === cell.fieldId);
           if (!source || !field || JSON.stringify(source[cell.fieldId]) !== JSON.stringify(cell.value)) continue;
           batchUpdates.push({ recordId: cell.recordId, fieldId: cell.fieldId, value: field.type === 'multiSelect' ? [] : '' });
         }
         setCutBox(null);
      }
      
      if (neededRows > 0 && onPasteRecordsBatch) {
          onPasteRecordsBatch(batchUpdates, newRecords);
      } else if (onUpdateRecordsBatch && batchUpdates.length > 0) {
          onUpdateRecordsBatch(batchUpdates);
      } else {
          batchUpdates.forEach(u => onUpdateRecord(u.recordId, u.fieldId, u.value));
      }
    };

    const handleDeleteKey = (e: KeyboardEvent) => {
      if (isNativeEditableTarget(e.target)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
         if (!selectionBox && extraSelectedCells.length === 0) return;
         if (selectionBox && selectionBox.minR === 0 && selectionBox.maxR === data.records.length - 1 && extraSelectedCells.length === 0) {
             const fieldIds = [];
             for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                 fieldIds.push(visibleFields[c].id);
             }
             if (onDeleteField) {
                 fieldIds.forEach(id => onDeleteField(id));
                 setSelectionStart(null);
                 setSelectionEnd(null);
                 return;
             }
         }
         // Clear cells
         const batchUpdates = [];
         if (selectionBox) {
           for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
             for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                const field = visibleFields[c];
                batchUpdates.push({ recordId: data.records[r].id, fieldId: field.id, value: field.type === 'multiSelect' ? [] : '' });
             }
           }
         }
         extraSelectedCells.forEach(cell => {
             const field = visibleFields[cell.c];
             if (field) {
               batchUpdates.push({ recordId: data.records[cell.r].id, fieldId: field.id, value: field.type === 'multiSelect' ? [] : '' });
             }
         });
         
         if (onUpdateRecordsBatch && batchUpdates.length > 0) {
             onUpdateRecordsBatch(batchUpdates);
         } else {
             batchUpdates.forEach(u => onUpdateRecord(u.recordId, u.fieldId, u.value));
         }
      }
    };

    const handleCut = (e: ClipboardEvent) => handleCopy(e, true);

    const handleEscapeKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cutBox) {
         setCutBox(null);
      }
    };

    window.addEventListener('copy', handleCopy);
    window.addEventListener('cut', handleCut);
    window.addEventListener('paste', handlePaste);
    window.addEventListener('keydown', handleDeleteKey);
    window.addEventListener('keydown', handleEscapeKey);
    return () => {
      window.removeEventListener('copy', handleCopy);
      window.removeEventListener('cut', handleCut);
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('keydown', handleDeleteKey);
      window.removeEventListener('keydown', handleEscapeKey);
    };
  }, [selectionBox, selectionStart, selectionEnd, data, activeCell, onDeleteField, cutBox, extraSelectedCells, visibleFields, globalAttachmentPropsMap, onPasteRecordsBatch, onUpdateRecordsBatch, onUpdateRecord]);

  const heightClass = {
    short: 'h-[40px]',
    medium: 'h-[56px]',
    tall: 'h-[80px]',
    extra: 'h-[120px]'
  }[rowHeight];

  const handleDragStartCol = (e: React.DragEvent, id: string) => {
    let idsToDrag = [id];
    if (selectionBox && selectionBox.minR === 0 && selectionBox.maxR === data.records.length - 1) {
      const selectedIds = [];
      let isIdInSelection = false;
      for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
        const fieldId = visibleFields[c].id;
        selectedIds.push(fieldId);
        if (fieldId === id) isIdInSelection = true;
      }
      if (isIdInSelection && selectedIds.length > 1) {
        idsToDrag = selectedIds;
      }
    }
    
    setDraggedColId(idsToDrag.join(','));
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `col:${idsToDrag.join(',')}`); 
  };

  const handleDragStartRow = (e: React.DragEvent, id: string) => {
    setDraggedRowId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `row:${id}`);
  };

  const [generatingCells, setGeneratingCells] = useState<Set<string>>(new Set());




  const executeAIGenerateCell = async (record: any, field: Field, agentContext?: { batchId?: string; idempotencyKey?: string }) => {
            let resultText = '';
        const contextData: any = {};
        
        if (field.refFields && field.refFields.length > 0) {
          field.refFields.forEach(refId => {
            const refField = data.fields.find(f => f.id === refId);
            if (refField) {
              contextData[refField.name] = resolveFieldValueForAI(record[refId], refField, record, data.fields);
            }
          });
        }
        
        let promptString = field.prompt || "";
        let promptImageParts: any[] = [];
        let promptDataUrls: string[] = [];
        let promptOriginalUrls: string[] = [];
        let promptSourceUrls: string[] = [];
        
        if (field.type === 'aiImage' || field.type === 'aiVideo') {
           const cfg: any = field.type === 'aiVideo' ? (field.aiVideoConfig || {}) : (field.aiImageConfig || {});
           const { cleanString, parts, dataUrls, originalUrls, sourceUrls } = await getBase64ImageParts(promptString, data.fields, record, cfg);
           promptString = cleanString;
           promptImageParts = parts;
           promptDataUrls = dataUrls;
           promptOriginalUrls = originalUrls || [];
           promptSourceUrls = sourceUrls || [];
        } else {
           // Smart Text keeps the legacy path unless a Skill is explicitly selected/resolved.
           const textCfg = field.aiTextConfig || {};
           const resolvedInstruction = resolveTemplateString(promptString, data.fields, record);
           const resolvedSkillDisplayName = resolveTemplateString(textCfg.skillTemplate || '', data.fields, record).trim();

           if (resolvedSkillDisplayName) {
             const w = window as any;
             if (!w.electronAPI?.compileSkillContext) {
               throw new Error(lang === 'en'
                 ? 'Skill System requires the Electron desktop client.'
                 : 'Skill System 需要在 Electron 桌面端中运行。');
             }
             const compiledSkill = await w.electronAPI.compileSkillContext({
               displayName: resolvedSkillDisplayName,
               runtimeContext: contextData,
               userTask: resolvedInstruction
             });
             promptString = compiledSkill?.fullPrompt || resolvedInstruction;
           } else {
             // Legacy Smart Text prompt stays unchanged for full backward compatibility.
             promptString = `You are an AI assistant helping to evaluate a table row. Here is the data context for this row:\n\n${JSON.stringify(contextData, null, 2)}\n\nBased ONLY on the context provided, perform the following instruction and respond with the concise result. Do not include markdown formatting or conversational filler.\n\nInstruction: ${resolvedInstruction}`;
           }
        }
        
        let resultParams: any = '';
        let finalOriginalUrls: string[] = [];
        let finalSourceUrls: string[] = [];

        if (field.type === 'aiImage') {
          const cfg = field.aiImageConfig || {};
          const count = cfg.count || 1;
          const defaultGifControls = useDefaultGifControls(cfg);
          const rawImageControls = {
            mode: resolveTemplateString(cfg.mode || 'standard', data.fields, record),
            quality: resolveTemplateString(cfg.quality || '', data.fields, record),
            complexity: resolveTemplateString(cfg.complexity || 'medium', data.fields, record),
            outputFormat: resolveTemplateString(cfg.outputFormat || 'png', data.fields, record),
            frameCount: defaultGifControls ? '9' : resolveTemplateString(cfg.frameCount || '9', data.fields, record),
            frameDurationMs: defaultGifControls ? '200' : resolveTemplateString(cfg.frameDurationMs || '200', data.fields, record),
            thinkingLevel: resolveTemplateString(cfg.thinkingLevel || 'minimal', data.fields, record),
            background: resolveTemplateString(cfg.background || 'AUTO', data.fields, record),
            webSearch: resolveTemplateString(cfg.webSearch || 'false', data.fields, record)
          };
          if (!cfg.mode) rawImageControls.mode = '';
          const imageControls = normalizeImageControls(rawImageControls);
          
          const hasCustomRatioTemplate = typeof cfg.ratio === 'string' && cfg.ratio.trim() !== '';
          const ratioRaw = resolveTemplateString(hasCustomRatioTemplate ? cfg.ratio : '1:1', data.fields, record);
          let ratio = ratioRaw.replace(/：/g, ':').trim();
          // Retouch always derives its output canvas from the FIRST source image.
          // Saved cropData.ratio wins over the UI ratio (and over Qwen's custom ratio).
          // If there is no saved crop, its true image aspect ratio is read below.
          const cropAspectRatio = cfg.isRetouchMode
            ? getRetouchCropAspectRatio(cfg, data.fields, record)
            : null;
          let retouchRatioSource: 'crop' | 'image' | null = cropAspectRatio ? 'crop' : null;
          if (cropAspectRatio) ratio = cropAspectRatio;

          let resolutionRaw = resolveTemplateString(cfg.resolution || "1024x1024", data.fields, record);
          let resolution = resolutionRaw.trim().toLowerCase();
          
          const enabledImageProviders = getEnabledProviders(modelSettings.image);
          if (enabledImageProviders.length === 0) {
            throw new Error(
              lang === 'en'
                ? 'No image API configuration is currently enabled. Open API Settings and enable one.'
                : '当前没有启用任何图片 API 配置。请前往“API 和模型配置”打开一项。'
            );
          }

          const defaultImgSet = enabledImageProviders[0];
          let resolvedModel = parseProviderModels(defaultImgSet)[0] || 'dall-e-3';

          if (cfg.modelTemplate) {
             let template = resolveTemplateString(cfg.modelTemplate, data.fields, record);
             if (template.trim()) {
               resolvedModel = template.trim();
             }
          }

          const imgSet = findEnabledProviderForModel(
            modelSettings.image,
            resolvedModel,
            lang === 'en' ? 'image' : '图片',
            lang
          );

          let finalPrompt = promptString;
          let imageParts: any[] = [...promptImageParts];
          let finalDataUrls: string[] = [...promptDataUrls];
          finalOriginalUrls = [...promptOriginalUrls];
          finalSourceUrls = [...promptSourceUrls];
          let firstSourceImageDataUrl: string | undefined;
          let sourceOriginalUrls: string[] = [];
          if (cfg.sourceImageTemplate) {
             const { parts, dataUrls, originalUrls, sourceUrls } = await getBase64ImageParts(cfg.sourceImageTemplate, data.fields, record, cfg);
             firstSourceImageDataUrl = dataUrls[0];
             sourceOriginalUrls = originalUrls || [];
             imageParts = [...imageParts, ...parts];
             finalDataUrls = [...finalDataUrls, ...dataUrls];
             finalOriginalUrls = [...finalOriginalUrls, ...(originalUrls || [])];
             finalSourceUrls = [...finalSourceUrls, ...(sourceUrls || [])];
          }
          if (cfg.isRetouchMode && firstSourceImageDataUrl && !retouchRatioSource) {
             const sourceRatio = await readRetouchFirstImageAspectRatio(firstSourceImageDataUrl);
             if (!sourceRatio) {
               throw new Error('局部修图无法读取第一张原始图片的比例，请确认引用的第一张图片可访问。');
             }
             ratio = sourceRatio;
             retouchRatioSource = 'image';
          }

          const res4kMap: Record<string, string> = {
            '1:1': '4096x4096',
            '16:9': '4096x2304',
            '9:16': '2304x4096',
            '4:3': '4096x3072',
            '3:4': '3072x4096'
          };
          const res2kMap: Record<string, string> = {
            '1:1': '2048x2048',
            '16:9': '2048x1152',
            '9:16': '1152x2048',
            '4:3': '2048x1536',
            '3:4': '1536x2048'
          };
          const hdMap: Record<string, string> = {
             '1:1': '1024x1024',
             '16:9': '1792x1024',
             '9:16': '1024x1792',
             '4:3': '1024x1024',
             '3:4': '1024x1024'
          };
          const sizeStr = (resolution === '4k') ? (res4kMap[ratio] || '4096x4096') : (resolution === '2k') ? (res2kMap[ratio] || '2048x2048') : (hdMap[ratio] || "1024x1024");

          if (imgSet.provider === 'gemini') {
            throw new Error("Local Gemini Image generation not natively supported in this preview without vertex AI. Please use OpenAI-compatible proxy for images.");
          } else if (imgSet.provider === 'flow' || imgSet.provider === 'lingwu' || imgSet.provider === 'comfyui') {
            const w = window as any;
            if (!w.electronAPI || !w.electronAPI.generateLingwuImage) {
               throw new Error("Local image generation requires the application to run inside the Electron client.");
            }
            if (imgSet.provider === 'lingwu' && !imgSet.key) throw new Error("Lingwu API Key is required for Image Generation");
            
            const normalizedModelName = String(resolvedModel || '').trim().toLowerCase();
            const isQwenComfyModel = imgSet.provider === 'comfyui' && ['qwen-image-2.1', 'qwen-image-2.1-local', 'qwen-image-2.1-transparent-local', 'qwen-image-2.1-face', 'qwen-image-2.1-face-local', 'qwen-image-2.1-consistency-local'].includes(normalizedModelName);
            const supportsQwenLoraProfiles = imgSet.provider === 'comfyui' && supportsQwenConsistencyLora(normalizedModelName);
            // Retouch source ratio has priority over ANY user's ratio setting.
            // Normal Qwen I2I still uses the native first-image latent on auto/unset.
            const providerImages = imgSet.provider === 'flow' ? finalDataUrls : isQwenComfyModel && cfg.isRetouchMode
              ? retouchReferenceImages(sourceOriginalUrls, promptOriginalUrls)
              : finalOriginalUrls;
            const requestedAspectRatio = imageRatioRequest({
              isQwen: isQwenComfyModel,
              hasImages: providerImages.length > 0,
              isRetouchMode: !!cfg.isRetouchMode,
              hasRetouchSourceRatio: !!retouchRatioSource,
              hasCustomRatioTemplate,
              configuredRatio: ratioRaw.replace(/：/g, ':').trim(),
              resolvedRatio: ratio
            });
            // Map the prompt and params
            const params: any = {
                ...(imgSet.provider === 'comfyui' ? imageControls : rawImageControls),
                imageSize: String(resolution || '1K').toUpperCase(),
                ...(requestedAspectRatio ? { aspectRatio: requestedAspectRatio } : {}),
                loraProfiles: supportsQwenLoraProfiles
                  ? resolveImageLoraProfilesForRecord(cfg, resolvedModel, data.fields, record)
                  : undefined,
                images: providerImages.length > 0 ? providerImages : undefined
            };
            
            const {filename: finalFilename, folderPath: finalFolderPath} =
              imageOutputConfig(field, data.fields, record, finalSourceUrls[0]);

            const imageResize = resolveRetouchImageResize(
                cfg,
                data.fields,
                record
            );

            const results = [];
            for (let i = 0; i < count; i++) {
                try {
                    const jobInfo = await w.electronAPI.generateLingwuImage({
                        tableId: tableId,
                        recordId: record.id,
                        fieldId: field.id,
                        viewMode: viewMode,
                         generationIndex: i,
                        agentBatchId: agentContext?.batchId || null,
                        agentIdempotencyKey: agentContext?.idempotencyKey || null,
                         provider: imgSet.provider,
                         prompt: finalPrompt,
                        model: resolvedModel,
                        params: params,
                        count: 1,
                        apiKey: imgSet.key,
                        ...(imgSet.provider === 'flow' ? {flow:imgSet.flow} : {}),
                        endpoint: imgSet.endpoint || (imgSet.provider === 'comfyui' ? 'http://127.0.0.1:8188' : 'https://api.lingwu.example.com'),
                        comfyuiBatPath: imgSet.provider === 'comfyui' ? (localStorage.getItem('bitable_comfyui_bat_path') || '') : '',
                        ossConfig: imgSet.provider === 'flow' ? undefined : modelSettings?.oss,
                        downloadConfig: {
                            filename: finalFilename,
                            folderPath: finalFolderPath,
                            ...(isTT26ImageModel(resolvedModel) ? { requestedFormat: rawImageControls.outputFormat || 'png' } : {}),
                            ...(imageResize ? { imageResize } : {})
                        }
                    });
                    results.push({ type: 'networkJob', jobId: jobInfo.localJobId });
                } catch (err) {
                    if (results.length > 0) {
                        console.error(`Partial failure creating image job ${i + 1}/${count}`, err);
                        break;
                    } else {
                        throw err;
                    }
                }
            }
            resultParams = results;
          } else if (imgSet.provider === 'gemini-custom') {
            if (!imgSet.key) throw new Error("Gemini API Key is required for Image Generation");
            let imgEndpoint = imgSet.endpoint || 'https://generativelanguage.googleapis.com/v1beta';
            if (imgEndpoint.endsWith('/')) imgEndpoint = imgEndpoint.slice(0, -1);
            if (!imgEndpoint.includes(':predict') && !imgEndpoint.includes(':generateContent') && !imgEndpoint.includes(':generateImages')) {
               imgEndpoint = `${imgEndpoint}/models/${resolvedModel}:generateContent`;
            }
            
            const fetchPromises = Array.from({ length: count }).map(async () => {
              let payload;
              if (imgEndpoint.includes(':predict')) {
                payload = {
                  instances: [
                    { prompt: finalPrompt }
                  ],
                  parameters: {
                    sampleCount: 1,
                    ...buildImageControlParams(resolvedModel, rawImageControls),
                    aspectRatio: ratio
                  }
                };
              } else {
                const geminiImageSize = resolution ? resolution.toUpperCase() : undefined;
                const imageConfig: any = { aspectRatio: ratio, numberOfImages: 1 };
                if (geminiImageSize && geminiImageSize !== '1K') {
                   imageConfig.imageSize = geminiImageSize;
                }
                payload = {
                  contents: [{ parts: [...imageParts, { text: finalPrompt }], role: 'user' }],
                  generationConfig: {
                    responseModalities: ["IMAGE"],
                    ...buildImageControlParams(resolvedModel, rawImageControls, 'gemini'),
                    imageConfig
                  }
                };
              }
              const res = await fetch(`${imgEndpoint}?key=${imgSet.key}`, {
                method: 'POST',
                headers: {
                   'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
              });
              const json = await res.json();
              if (json.error) throw new Error(json.error.message);
              
              let newUrls: string[] = [];
              if (json.predictions && json.predictions.length > 0) {
                 newUrls = json.predictions.map((p: any) => `data:image/png;base64,${p.bytesBase64Encoded}`);
              } else if (json.candidates && json.candidates.length > 0 && json.candidates[0].content?.parts) {
                 for (const part of json.candidates[0].content.parts) {
                   if (part.inlineData) {
                     newUrls.push(`data:${part.inlineData.mimeType};base64,${part.inlineData.data}`);
                   } else if (part.text) {
                     const match = part.text.match(/!\[.*?\]\((.*?)\)/);
                     if (match) newUrls.push(match[1]);
                     else newUrls.push(part.text);
                   }
                 }
              } else {
                 throw new Error("Invalid response from Gemini Custom Image Endpoint");
              }
              return newUrls;
            });
            
            const resultsNested = await Promise.all(fetchPromises);
            resultParams = resultsNested.flat();
          } else {
            if (!imgSet.key) throw new Error("OpenAI API Key is required for Image Generation");
            const imgEndpoint = (imgSet.endpoint || 'https://api.openai.com/v1').replace('/chat/completions', '') + '/images/generations';
            
            const payload: any = {
              model: resolvedModel,
              prompt: finalPrompt,
              n: count,
              size: sizeStr,
              response_format: 'b64_json',
              ...buildImageControlParams(resolvedModel, rawImageControls)
            };
            if (finalDataUrls && finalDataUrls.length > 0) {
              payload.base64Array = finalDataUrls;
            }

            const res = await fetch(imgEndpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${imgSet.key}`
              },
              body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (json.error) throw new Error(json.error.message);
            const urls = json.data.map((d: any) => d.url || (d.b64_json ? `data:image/png;base64,${d.b64_json}` : null)).filter(Boolean);
            resultParams = urls;
          }
        } else if (field.type === 'aiVideo') {
           const cfg = field.aiVideoConfig || {};
           
           let ratioRaw = resolveTemplateString(cfg.ratio || "16:9", data.fields, record);
           let ratio = ratioRaw.replace(/：/g, ':').trim();
           
           let resolution = resolveTemplateString(cfg.resolution || "1080P", data.fields, record).trim();
           let mode = resolveTemplateString(cfg.mode || "fast", data.fields, record).trim();
           let h3Mode = resolveTemplateString(cfg.h3Mode || "auto", data.fields, record).trim();
           let durationRaw = resolveTemplateString(cfg.duration || "10", data.fields, record).trim();
           let duration = parseInt(durationRaw) || 10;
           
           // Collect reference images or videos
           finalOriginalUrls = [...promptOriginalUrls];
           finalSourceUrls = [...promptSourceUrls];
           if (cfg.sourceImageTemplate) {
              const { originalUrls, sourceUrls } = await getBase64ImageParts(cfg.sourceImageTemplate, data.fields, record, cfg);
              finalOriginalUrls = [...finalOriginalUrls, ...(originalUrls || [])];
              finalSourceUrls = [...finalSourceUrls, ...(sourceUrls || [])];
           }
           
           const enabledVideoProviders = getEnabledProviders(modelSettings.video);
           if (enabledVideoProviders.length === 0) {
              throw new Error(
                lang === 'en'
                  ? 'No video API configuration is currently enabled. Open API Settings and enable one.'
                  : '当前没有启用任何视频 API 配置。请前往“API 和模型配置”打开一项。'
              );
           }

           const defaultVidSet = enabledVideoProviders[0];
           let resolvedModel = parseProviderModels(defaultVidSet)[0] || 'video-v1';
           if (cfg.modelTemplate) {
              let template = resolveTemplateString(cfg.modelTemplate, data.fields, record);
              if (template.trim()) resolvedModel = template.trim();
           }
           const vidSet = findEnabledProviderForModel(
             modelSettings.video,
             resolvedModel,
             lang === 'en' ? 'video' : '视频',
             lang
           );

           if (vidSet.provider !== 'lingwu' && vidSet.provider !== 'comfyui') {
              throw new Error("This video provider is not supported. Please select Lingwu or ComfyUI.");
           }
           const w = window as any;
           if (!w.electronAPI || !w.electronAPI.generateLingwuVideo) {
              throw new Error("Lingwu AI Video generation requires the application to run inside the electron client.");
           }
           if (vidSet.provider === 'lingwu' && !vidSet.key) throw new Error("Lingwu API Key is required for Video Generation");

           // v2.6.1: preserve per-media trimData for audio/video references.
           // Images keep the existing getBase64ImageParts path so cropData behavior remains unchanged.
           const structuredMediaRefs = collectMediaReferenceItems([
              field.prompt || '',
              cfg.sourceImageTemplate || '',
              cfg.sourceVideoTemplate || '',
              cfg.sourceAudioTemplate || ''
           ], data.fields, record);

           const images: string[] = finalOriginalUrls.filter(url => detectExportMediaType({}, url) === 'image');
           const structuredVideos = structuredMediaRefs.filter(item => detectExportMediaType(item, item.url) === 'video');
           const structuredAudio = structuredMediaRefs.filter(item => detectExportMediaType(item, item.url) === 'audio');
           const fallbackVideos = finalOriginalUrls.filter(url => detectExportMediaType({}, url) === 'video');
           const fallbackAudio = finalOriginalUrls.filter(url => detectExportMediaType({}, url) === 'audio');
           const videos: Array<string | MediaReferenceItem> = structuredVideos.length > 0 ? structuredVideos : fallbackVideos;
           const audio: Array<string | MediaReferenceItem> = structuredAudio.length > 0 ? structuredAudio : fallbackAudio;

           const params: any = {
              resolution,
              aspectRatio: ratio,
              mode,
              h3Mode,
              duration,
              sound: cfg.sound === 'true',
              enhancePrompt: cfg.enhancePrompt === 'true'
           };

            let finalFilename = '';
            let finalFolderPath = '';
            if (cfg.filenameTemplate || cfg.folderPath) {
                const { filename: defaultFilename, folderPath: defaultFolderPath } = resolveFilenameAndFolder(cfg.filenameTemplate || 'video', cfg.folderPath || '', data.fields, record);
                finalFilename = defaultFilename;
                finalFolderPath = defaultFolderPath;
            }

           const jobInfo = await w.electronAPI.generateLingwuVideo({
                tableId: tableId,
                recordId: record.id,
                fieldId: field.id,
                viewMode: viewMode,
                generationIndex: 0,
                agentBatchId: agentContext?.batchId || null,
                agentIdempotencyKey: agentContext?.idempotencyKey || null,
                provider: vidSet.provider,
                prompt: promptString,
                model: resolvedModel,
                params: params,
                images: images,
                videos: videos,
                audio: audio,
                apiKey: vidSet.key,
                endpoint: vidSet.endpoint || (vidSet.provider === 'comfyui' ? 'http://127.0.0.1:8188' : 'https://api.ai6700.com/api'),
                comfyuiBatPath: vidSet.provider === 'comfyui' ? (localStorage.getItem('bitable_comfyui_bat_path') || '') : '',
                ossConfig: modelSettings?.oss,
                downloadConfig: { filename: finalFilename, folderPath: finalFolderPath }
           });
           
           resultParams = [{ type: 'networkJob', jobId: jobInfo.localJobId }];
        } else {
          const cfg = field.aiTextConfig || {};
          const enabledTextProviders = getEnabledProviders(modelSettings.text);
          if (enabledTextProviders.length === 0) {
            throw new Error(
              lang === 'en'
                ? 'No text API configuration is currently enabled. Open API Settings and enable one.'
                : '当前没有启用任何文本 API 配置。请前往“API 和模型配置”打开一项。'
            );
          }

          const defaultTxtSet = enabledTextProviders[0];
          let resolvedModel = parseProviderModels(defaultTxtSet)[0] || 'gpt-3.5-turbo';

          if (cfg.modelTemplate) {
             let template = cfg.modelTemplate;
             data.fields.forEach(f => {
               template = template.replace(new RegExp(`\\{${f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`, 'g'), String(record[f.id] || ''));
             });
             if (template.trim()) {
               resolvedModel = template.trim();
             }
          } else if (defaultTxtSet.provider === 'gemini' && parseProviderModels(defaultTxtSet).length === 0) {
             resolvedModel = 'gemini-1.5-flash';
          }

          const txtSet = parseProviderModels(defaultTxtSet).length === 0 && !cfg.modelTemplate
            ? defaultTxtSet
            : findEnabledProviderForModel(
                modelSettings.text,
                resolvedModel,
                lang === 'en' ? 'text' : '文本',
                lang
              );

          let textParts: any[] = [{ text: promptString }];
          if (cfg.sourceImageTemplate) {
             const { parts } = await getBase64ImageParts(cfg.sourceImageTemplate, data.fields, record, cfg);
             textParts = [...parts, ...textParts];
          }

          if (txtSet.provider === 'gemini' || txtSet.provider === 'gemini-custom') {
            if (!txtSet.key) throw new Error("Gemini API Key is required");
            let endpoint = txtSet.endpoint || `https://generativelanguage.googleapis.com/v1beta/models/${resolvedModel}:generateContent`;
            
            if (endpoint.endsWith('/')) endpoint = endpoint.slice(0, -1);
            if (!endpoint.includes(':generateContent')) {
               endpoint = `${endpoint}/models/${resolvedModel}:generateContent`;
            }
              
            const res = await fetch(`${endpoint}?key=${txtSet.key}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                 contents: [{ parts: textParts, role: 'user' }]
              })
            });
            const resData = await res.json();
            if (resData.error) throw new Error(resData.error.message);
            resultParams = resData.candidates?.[0]?.content?.parts?.[0]?.text || '';
          } else {
            if (!txtSet.key) throw new Error("OpenAI API Key is required");
            
            let messageContent: any = promptString;
            if (textParts.length > 1) {
              messageContent = textParts.map(p => {
                if (p.inlineData) {
                  return { type: 'image_url', image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } };
                } else if (p.text) {
                  return { type: 'text', text: p.text };
                }
                return p;
              });
            }

            let apiEndpoint = txtSet.endpoint || 'https://api.openai.com/v1';
            apiEndpoint = apiEndpoint.replace(/\/$/, '');
            if (!apiEndpoint.endsWith('/chat/completions')) {
               apiEndpoint += '/chat/completions';
            }
            
            const res = await fetch(apiEndpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${txtSet.key}`
              },
              body: JSON.stringify({
                model: resolvedModel,
                messages: [{ role: 'user', content: messageContent }]
              })
            });
            const json = await res.json();
            if (json.error) throw new Error(json.error.message);
            if (!json.choices || !json.choices.length) throw new Error("Invalid response from text API");
            resultParams = json.choices[0].message.content;
          }
        }
        
        let finalResultParams = resultParams;
        if (field.type === 'aiImage' || field.type === 'aiVideo') {
           const existing = Array.isArray(record[field.id]) ? record[field.id] : (record[field.id] ? [record[field.id]] : []);
           const resultArray = Array.isArray(resultParams) ? resultParams : [resultParams];
           const networkJobItems = resultArray.filter(isNetworkJobCellItem);

           if (networkJobItems.length > 0) {
             finalResultParams = [...existing, ...networkJobItems];
             onUpdateRecord(record.id, field.id, finalResultParams);
             return finalResultParams;
           }

           const directUrlResults = resultArray.filter((value): value is string => typeof value === 'string' && value.trim() !== '');
           let downloadedUrls: string[] = [...directUrlResults];
           
           if (directUrlResults && directUrlResults.length > 0) {
              const cfg: any = field.type === 'aiVideo' ? (field.aiVideoConfig || {}) : (field.aiImageConfig || {});
              if (cfg.filenameTemplate || cfg.folderPath || cfg.isRetouchMode) {
                 const {filename: finalFilename,folderPath: finalFolderPath} = field.type === 'aiImage'
                   ? imageOutputConfig(field,data.fields,record,finalSourceUrls[0])
                   : resolveFilenameAndFolder(cfg.filenameTemplate || 'video', cfg.folderPath || '', data.fields, record);

                 let targetW = 0;
                 let targetH = 0;
                 if (cfg.isRetouchMode && field.type === 'aiImage' && cfg.scaleToSource !== false) {
                     const template = cfg.sourceImageTemplate || '';
                     const matches = data.fields
                        .map(f => ({ f, index: template.indexOf(`{${f.name}}`) }))
                        .filter(m => m.index !== -1)
                        .sort((a, b) => a.index - b.index);

                     for (let match of matches) {
                        const f = match.f;
                        let val = record[f.id];
                        if (val) {
                           const arr = Array.isArray(val) ? works(val) : (typeof val==='string' ? val.split(',') : [val]);
                           const first = arr[0];
                           if (first && typeof first === 'object' && first.cropData) {
                               const cr = first.cropData;
                               if (cr.imgW && cr.imgH && cr.naturalW && cr.naturalH && cr.scale && cr.maskW && cr.maskH) {
                                  targetW = Math.round((cr.maskW / cr.scale) * (cr.naturalW / cr.imgW));
                                  targetH = Math.round((cr.maskH / cr.scale) * (cr.naturalH / cr.imgH));
                               }
                               break;
                           }
                        }
                     }
                 }
                 
                 const savedUrls: string[] = [];
                 for (let i = 0; i < directUrlResults.length; i++) {
                     let urlToDownload = directUrlResults[i];
                     if (typeof urlToDownload !== 'string') {
                         continue;
                     }
                     let ext = field.type === 'aiVideo' ? '.mp4' : '.png'; // default fallback
                     if (urlToDownload.includes('.mp4')) ext = '.mp4';
                     else if (urlToDownload.includes('.mov')) ext = '.mov';
                     else if (urlToDownload.includes('.webm')) ext = '.webm';
                     
                     if (targetW > 0 && targetH > 0) {
                         try {
                              const resizedUrl = await new Promise<string>((resolve) => {
                                   const img = new Image();
                                   img.crossOrigin = "anonymous";
                                   img.onload = () => {
                                        const cvs = document.createElement('canvas');
                                        cvs.width = targetW;
                                        cvs.height = targetH;
                                        const ctx = cvs.getContext('2d');
                                        if (ctx) {
                                            ctx.drawImage(img, 0, 0, targetW, targetH);
                                            resolve(cvs.toDataURL('image/png'));
                                        } else resolve(urlToDownload);
                                   };
                                   img.onerror = () => resolve(urlToDownload);
                                   // Try to handle mixed content or missing cors header by fetching as blob locally if possible
                                   // but generic images should load if crossOrigin is set properly on OSS
                                   img.src = urlToDownload;
                              });
                              urlToDownload = resizedUrl;
                              ext = '.png';
                         } catch(e) { console.error("Resize failed", e); }
                     }
                     
                     const savedPath = await triggerDownload(urlToDownload, finalFilename + (resultParams.length > 1 ? `_${i+1}` : '') + ext, finalFolderPath);
                     savedUrls.push(savedPath || urlToDownload);
                 }
                 downloadedUrls = savedUrls;
              }
           }
           finalResultParams = [...existing, ...downloadedUrls];
        }
        
        onUpdateRecord(record.id, field.id, finalResultParams);
        return finalResultParams;
  };


  const getAgentInteractiveContext = async () => {
    const cells = new Map<string, { rowId: string; fieldId: string; rowIndex: number; fieldIndex: number }>();
    const addCell = (r: number, c: number) => {
      const row = data.records[r];
      const field = visibleFields[c];
      if (!row || !field) return;
      cells.set(`${row.id}::${field.id}`, { rowId: row.id, fieldId: field.id, rowIndex: r, fieldIndex: c });
    };
    if (selectionBox) {
      for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
        for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) addCell(r, c);
      }
    }
    extraSelectedCells.forEach(cell => addCell(cell.r, cell.c));
    if (cells.size === 0 && activeCell) {
      const r = data.records.findIndex(record => record.id === activeCell.recordId);
      const c = visibleFields.findIndex(field => field.id === activeCell.fieldId);
      if (r >= 0 && c >= 0) addCell(r, c);
    }
    const selectedCells = [...cells.values()];
    return {
      tableId,
      viewMode,
      activeCell: activeCell ? { rowId: activeCell.recordId, fieldId: activeCell.fieldId } : null,
      selectionAvailable: selectedCells.length > 0,
      selection: selectedCells.length > 0 ? {
        cells: selectedCells,
        rowIds: Array.from(new Set(selectedCells.map(cell => cell.rowId))),
        fieldIds: Array.from(new Set(selectedCells.map(cell => cell.fieldId))),
        rectangular: !!selectionBox && extraSelectedCells.length === 0,
        bounds: selectionBox ? { ...selectionBox } : null
      } : null,
      visibleRowIds: visibleRowsInfo.indices.filter(index => !visibleRowsInfo.cacheMap.get(index)?.isRowHidden).map(index => data.records[index]?.id).filter(Boolean),
      visibleFieldIds: visibleFields.map(field => field.id)
    };
  };

  const queryAgentRows = async (params: any) => {
    const scope = params?.scope === 'current_view' ? 'current_view' : 'all';
    const currentVisibleRows = visibleRowsInfo.indices.filter(index => !visibleRowsInfo.cacheMap.get(index)?.isRowHidden).map(index => data.records[index]).filter(Boolean);
    let rows = scope === 'current_view' ? [...currentVisibleRows] : [...(allRecords?.length ? allRecords : data.records)];
    const requestedRowIds = Array.isArray(params?.rowIds) ? params.rowIds.map(String) : null;
    if (requestedRowIds) {
      const wanted = new Set(requestedRowIds);
      rows = rows.filter(row => wanted.has(row.id));
    }
    const filter = params?.filter;
    if (filter?.conditions && Array.isArray(filter.conditions)) {
      const logic = filter.logic === 'or' ? 'or' : 'and';
      const matchesCondition = (record: any, condition: any) => {
        const field = data.fields.find(item => item.id === condition.fieldId);
        if (!field) return false;
        const raw = record[field.id];
        const resolved = resolveFieldValueForAI(raw, field, record, data.fields);
        const empty = resolved === null || resolved === undefined || resolved === '' || (Array.isArray(resolved) && resolved.length === 0);
        if (condition.operator === 'empty') return empty;
        if (condition.operator === 'not_empty') return !empty;
        const values = Array.isArray(resolved) ? resolved : [resolved];
        const normalized = values.map(value => String(value ?? '').trim().toLowerCase());
        const expected = condition.value;
        const expectedText = String(expected ?? '').trim().toLowerCase();
        if (condition.operator === 'equals') return normalized.includes(expectedText);
        if (condition.operator === 'not_equals') return !normalized.includes(expectedText);
        if (condition.operator === 'contains') return normalized.some(value => value.includes(expectedText));
        if (condition.operator === 'not_contains') return normalized.every(value => !value.includes(expectedText));
        if (condition.operator === 'in') {
          const set = new Set((Array.isArray(expected) ? expected : [expected]).map(value => String(value).trim().toLowerCase()));
          return normalized.some(value => set.has(value));
        }
        const left = Number(values[0]);
        const right = Number(expected);
        if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
        if (condition.operator === 'gt') return left > right;
        if (condition.operator === 'gte') return left >= right;
        if (condition.operator === 'lt') return left < right;
        if (condition.operator === 'lte') return left <= right;
        return false;
      };
      rows = rows.filter(record => {
        const results = filter.conditions.map((condition: any) => matchesCondition(record, condition));
        return logic === 'or' ? results.some(Boolean) : results.every(Boolean);
      });
    }
    const sortRules = params?.sort ? (Array.isArray(params.sort) ? params.sort : [params.sort]) : [];
    if (sortRules.length) {
      rows.sort((a: any, b: any) => {
        for (const rule of sortRules) {
          const field = data.fields.find(item => item.id === rule.fieldId);
          if (!field) continue;
          const av = resolveFieldValueForAI(a[field.id], field, a, data.fields);
          const bv = resolveFieldValueForAI(b[field.id], field, b, data.fields);
          let cmp = 0;
          if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
          else cmp = String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true, sensitivity: 'base' });
          if (cmp !== 0) return rule.direction === 'desc' ? -cmp : cmp;
        }
        return 0;
      });
    }
    const requestedFields = Array.isArray(params?.fields) && params.fields.length ? params.fields.map(String) : data.fields.map(field => field.id);
    const includeComputed = params?.includeComputed === true;
    const offset = Math.max(0, Number.parseInt(String(params?.cursor || '0'), 10) || 0);
    const limit = Math.max(1, Math.min(500, Number(params?.limit) || 100));
    const page = rows.slice(offset, offset + limit);
    const formatted = page.map((record: any) => {
      const values: any = {};
      const displayValues: any = {};
      const computedValues: any = {};
      requestedFields.forEach((fieldId: string) => {
        const field = data.fields.find(item => item.id === fieldId);
        if (!field) return;
        values[fieldId] = record[fieldId];
        const resolved = resolveFieldValueForAI(record[fieldId], field, record, data.fields);
        displayValues[fieldId] = resolved;
        if (includeComputed && field.type === 'formula') computedValues[fieldId] = resolved;
      });
      return { id: record.id, values, displayValues, ...(includeComputed ? { computedValues } : {}) };
    });
    return {
      rows: formatted,
      totalMatched: rows.length,
      scope,
      includeComputed,
      nextCursor: offset + page.length < rows.length ? String(offset + page.length) : null
    };
  };

  const sanitizeAgentProvider = (provider: any) => ({
    id: provider?.id || null,
    name: provider?.name || null,
    provider: provider?.provider || null,
    enabled: isProviderEnabled(provider),
    models: parseProviderDisplayModels(provider),
    aliases: String(provider?.modelAliases || '').split(',').map((value: string) => value.trim()).filter(Boolean),
    credentialReady: provider?.provider === 'comfyui' ? true : !!String(provider?.key || '').trim()
  });

  const getRegisteredComfyUIWorkflows = async () => {
    const w = window as any;
    if (!w.electronAPI?.listComfyUIWorkflows) return [];
    try {
      const workflows = await w.electronAPI.listComfyUIWorkflows();
      return Array.isArray(workflows) ? workflows : [];
    } catch (_) {
      return [];
    }
  };

  const getAgentGenerationCapabilities = async () => ({
    text: normalizeProviderList(modelSettings?.text).map(sanitizeAgentProvider),
    image: normalizeProviderList(modelSettings?.image).map(sanitizeAgentProvider),
    video: normalizeProviderList(modelSettings?.video).map(sanitizeAgentProvider),
    comfyuiWorkflows: await getRegisteredComfyUIWorkflows(),
    lingwuImageProfiles: listLingwuImageModelProfiles(),
    safety: {
      secretsExposed: false,
      enabledOnlyForRun: true
    }
  });

  const resolveAgentProviderForRow = (field: Field, record: any) => {
    const providerGroup = field.type === 'aiText' ? modelSettings?.text : field.type === 'aiImage' ? modelSettings?.image : modelSettings?.video;
    const enabledProviders = getEnabledProviders(providerGroup || []);
    if (enabledProviders.length === 0) return { errorCode: 'PROVIDER_UNAVAILABLE', errorMessage: 'No enabled provider configuration.' };
    const defaultProvider = enabledProviders[0];
    const cfg: any = field.type === 'aiVideo' ? (field.aiVideoConfig || {}) : field.type === 'aiImage' ? (field.aiImageConfig || {}) : (field.aiTextConfig || {});
    let resolvedModel = parseProviderModels(defaultProvider)[0] || (field.type === 'aiText' ? 'gpt-3.5-turbo' : field.type === 'aiImage' ? 'dall-e-3' : 'video-v1');
    if (cfg.modelTemplate) {
      const candidate = resolveTemplateString(cfg.modelTemplate, data.fields, record).trim();
      if (candidate) resolvedModel = candidate;
    } else if (field.type === 'aiText' && defaultProvider.provider === 'gemini' && parseProviderModels(defaultProvider).length === 0) {
      resolvedModel = 'gemini-1.5-flash';
    }
    let provider = defaultProvider;
    try {
      provider = field.type === 'aiText' && parseProviderModels(defaultProvider).length === 0 && !cfg.modelTemplate
        ? defaultProvider
        : findEnabledProviderForModel(providerGroup, resolvedModel, field.type === 'aiText' ? '文本' : field.type === 'aiImage' ? '图片' : '视频', lang);
    } catch (error: any) {
      return { errorCode: 'MODEL_PROVIDER_UNAVAILABLE', errorMessage: error?.message || String(error), resolvedModel };
    }
    if (field.type === 'aiVideo' && !['lingwu', 'comfyui'].includes(provider.provider)) {
      return { errorCode: 'PROVIDER_UNSUPPORTED', errorMessage: 'AI Video currently supports Lingwu or ComfyUI providers.', resolvedModel, provider };
    }
    if (field.type === 'aiImage' && provider.provider === 'gemini') {
      return { errorCode: 'PROVIDER_UNSUPPORTED', errorMessage: 'This Gemini image provider is not supported by the current generation runtime.', resolvedModel, provider };
    }
    const credentialReady = provider.provider === 'comfyui' || !!String(provider.key || '').trim();
    if (!credentialReady) return { errorCode: 'CREDENTIAL_MISSING', errorMessage: `Provider ${provider.provider || provider.name || ''} has no usable credential.`, resolvedModel, provider };
    return { resolvedModel, provider, credentialReady };
  };

  const agentSourceRecords = allRecords?.length ? allRecords : data.records;

  const agentGenerationIsEmpty = (field: Field, value: any) => {
    if (field.type === 'aiImage' || field.type === 'aiVideo') {
      return !value || (Array.isArray(value) && value.length === 0);
    }
    return value === undefined || value === null || value === '';
  };

  const previewAgentGeneration = async (params: any) => {
    const fieldId = String(params?.fieldId || '');
    const field = data.fields.find(f => f.id === fieldId);
    if (!field || !['aiText', 'aiImage', 'aiVideo'].includes(field.type)) {
      const err: any = new Error(`Generation field not found or unsupported: ${fieldId}`);
      err.code = field ? 'INVALID_FIELD_TYPE' : 'FIELD_NOT_FOUND';
      throw err;
    }
    const rowIds = Array.isArray(params?.rowIds) ? params.rowIds.map(String) : [];
    const mode = params?.mode === 'force' ? 'force' : 'missing_only';
    const registeredComfyUIWorkflows = await getRegisteredComfyUIWorkflows();
    const rows = rowIds.map((rowId: string) => {
      const record = agentSourceRecords.find(r => r.id === rowId);
      if (!record) return { rowId, ready: false, skipped: false, reasons: ['ROW_NOT_FOUND'], blockingReasons: [{ code: 'ROW_NOT_FOUND' }] };
      const existing = record[field.id];
      const skipped = mode === 'missing_only' && !agentGenerationIsEmpty(field, existing);
      const reasons: string[] = [];
      const blockingReasons: any[] = [];
      const addReason = (code: string, message?: string, details?: any) => {
        if (!reasons.includes(code)) reasons.push(code);
        blockingReasons.push({ code, ...(message ? { message } : {}), ...(details ? { details } : {}) });
      };
      const userResolvedPrompt = resolveTemplateString(field.prompt || '', data.fields, record);

      const providerInfo: any = resolveAgentProviderForRow(field, record);
      if (providerInfo.errorCode) addReason(providerInfo.errorCode, providerInfo.errorMessage, { model: providerInfo.resolvedModel || null });

      const cfg: any = field.type === 'aiVideo' ? (field.aiVideoConfig || {}) : field.type === 'aiImage' ? (field.aiImageConfig || {}) : (field.aiTextConfig || {});
      const mediaTemplates = [field.prompt || '', cfg.sourceImageTemplate || '', cfg.sourceVideoTemplate || '', cfg.sourceAudioTemplate || ''];
      const referencedMediaFields = data.fields.filter(refField => {
        if (!['attachment', 'aiImage', 'aiVideo', 'url'].includes(refField.type)) return false;
        const marker = `{${refField.name}}`;
        return mediaTemplates.some(template => template.includes(marker));
      });
      const mediaReferenceStates = referencedMediaFields.map(refField => {
        const items = works(normalizeAttachmentItems(record[refField.id])).filter(item => !isNetworkJobCellItem(item));
        return { fieldId: refField.id, fieldName: refField.name, itemCount: items.length };
      });
      // Match the regular UI generation path: media references are optional.
      // Existing instances keep their Crop/Trim metadata; empty fields are skipped and
      // ComfyUI H3 can route the request to text-to-video when no media remains.
      const warnings: any[] = buildOptionalMediaReferenceWarnings(mediaReferenceStates);

      const mediaRefs = collectMediaReferenceItems(mediaTemplates, data.fields, record);
      const counters: any = { image: 0, video: 0, audio: 0 };
      const media = mediaRefs.map((item: any) => {
        const mediaType = detectExportMediaType(item, item.url);
        counters[mediaType] += 1;
        const token = mediaType === 'image' ? `<Picture ${counters.image}>` : mediaType === 'video' ? `<Video ${counters.video}>` : `<Audio ${counters.audio}>`;
        return {
          token,
          mediaType,
          url: item.url,
          ...(item.cropData ? { cropData: item.cropData } : {}),
          ...(item.trimData ? { trimData: item.trimData } : {})
        };
      });

      const mediaCounts = media.reduce((counts: any, item: any) => {
        if (item.mediaType === 'image') counts.images += 1;
        if (item.mediaType === 'video') counts.videos += 1;
        if (item.mediaType === 'audio') counts.audio += 1;
        return counts;
      }, { images: 0, videos: 0, audio: 0 });
      const workflowValidation = validateSelectedWorkflowInputs(
        providerInfo.provider?.provider,
        providerInfo.resolvedModel,
        mediaCounts,
        registeredComfyUIWorkflows,
        field.type === 'aiImage' ? 'image' : field.type === 'aiVideo' ? 'video' : 'text'
      );
      workflowValidation.blockingReasons.forEach(reason => addReason(reason.code, reason.message, reason.details));
      const loraValidation = validateSelectedWorkflowLoraProfiles(
        workflowValidation.workflow,
        providerInfo.resolvedModel,
        field.type === 'aiImage'
          ? resolveImageLoraProfilesForRecord(cfg, providerInfo.resolvedModel, data.fields, record)
          : []
      );
      loraValidation.blockingReasons.forEach(reason => addReason(reason.code, reason.message, reason.details));
      const profileResolvedPrompt = composeLoraProfilePrompt(
        workflowValidation.workflow,
        loraValidation.appliedProfiles,
        userResolvedPrompt
      );
      const resolvedPrompt = composeRegisteredWorkflowPrompt(
        workflowValidation.workflow,
        cfg.mode,
        profileResolvedPrompt
      );
      if (!resolvedPrompt.trim()) addReason('PROMPT_EMPTY', 'Prompt resolves to an empty string.');

      let resolvedConfig: any = {
        model: providerInfo.resolvedModel || null,
        ...(workflowValidation.workflow ? { workflowId: workflowValidation.workflow.id } : {}),
        provider: providerInfo.provider?.provider || null,
        providerName: providerInfo.provider?.name || null,
        credentialReady: providerInfo.errorCode === 'CREDENTIAL_MISSING' ? false : (providerInfo.credentialReady ?? null)
      };
      if (field.type === 'aiVideo') {
        const durationRaw = resolveTemplateString(cfg.duration || '10', data.fields, record).trim();
        const duration = parseInt(durationRaw) || 10;
        const resolution = resolveTemplateString(cfg.resolution || '1080P', data.fields, record).trim();
        validateSelectedWorkflowResolution(workflowValidation.workflow, providerInfo.resolvedModel, resolution)
          .blockingReasons.forEach(reason => addReason(reason.code, reason.message, reason.details));
        const ratio = resolveTemplateString(cfg.ratio || '16:9', data.fields, record).replace(/：/g, ':').trim();
        const modeValue = resolveTemplateString(cfg.mode || 'fast', data.fields, record).trim();
        const h3ModeValue = resolveTemplateString(cfg.h3Mode || 'auto', data.fields, record).trim();
        const output = resolveFilenameAndFolder(cfg.filenameTemplate || 'video', cfg.folderPath || '', data.fields, record);
        resolvedConfig = {
          ...resolvedConfig,
          duration,
          durationSource: durationRaw,
          resolution,
          ratio,
          mode: modeValue,
          h3Mode: h3ModeValue,
          sound: cfg.sound === 'true',
          enhancePrompt: cfg.enhancePrompt === 'true',
          output: { folderPath: output.folderPath, filename: output.filename }
        };
      } else if (field.type === 'aiImage') {
        const workflowResolutions = workflowValidation.workflow?.capabilities?.resolutions || [];
        const flowImage = providerInfo.provider?.provider === 'flow';
        const defaultResolution = flowImage || workflowResolutions.some(value => String(value).toUpperCase() === '1K') ? '1K' : 'hd';
        const resolution = resolveTemplateString(cfg.resolution || defaultResolution, data.fields, record).trim();
        validateSelectedWorkflowResolution(workflowValidation.workflow, providerInfo.resolvedModel, resolution)
          .blockingReasons.forEach(reason => addReason(reason.code, reason.message, reason.details));
        const configuredRatio = resolveTemplateString(cfg.ratio || '1:1', data.fields, record).replace(/：/g, ':').trim();
        const cropRatio = cfg.isRetouchMode ? getRetouchCropAspectRatio(cfg, data.fields, record) : null;
        const ratio = cropRatio || (cfg.isRetouchMode && getFirstRetouchSourceItem(cfg, data.fields, record)
          ? '首张原始图片比例（生成时读取）' : configuredRatio);
        const output = imageOutputConfig(field, data.fields, record);
        const defaultGifControls = useDefaultGifControls(cfg);
        const rawImageControls = {
          mode: resolveTemplateString(cfg.mode || 'standard', data.fields, record),
          quality: resolveTemplateString(cfg.quality || 'auto', data.fields, record),
          complexity: resolveTemplateString(cfg.complexity || 'medium', data.fields, record),
          outputFormat: resolveTemplateString(cfg.outputFormat || 'png', data.fields, record),
          frameCount: defaultGifControls ? '9' : resolveTemplateString(cfg.frameCount || '9', data.fields, record),
          frameDurationMs: defaultGifControls ? '200' : resolveTemplateString(cfg.frameDurationMs || '200', data.fields, record),
          thinkingLevel: resolveTemplateString(cfg.thinkingLevel || 'minimal', data.fields, record),
          background: resolveTemplateString(cfg.background || 'AUTO', data.fields, record),
          webSearch: resolveTemplateString(cfg.webSearch || 'false', data.fields, record)
        };
        let providerImageParams: any = {};
        try {
          if (flowImage) {
            const model = providerInfo.resolvedModel.toLowerCase();
            const profile = getLingwuImageModelProfile(model);
            if (!cfg.isRetouchMode && !profile.allowedAspectRatios?.includes(ratio)) throw Error('Flow 不支持当前比例');
            if (model==='banana-3-flow' && !['1K','2K','1024X1024'].includes(resolution.toUpperCase())) throw Error('Flow 仅支持 1K 或 2K');
            providerImageParams = model.endsWith('lite-flow') ? {} : {thinkingLevel:rawImageControls.thinkingLevel};
          } else providerImageParams = buildImageControlParams(providerInfo.resolvedModel, rawImageControls);
        } catch (error: any) {
          addReason('IMAGE_PARAMETER_INVALID', error?.message || String(error));
        }
        const gifOutput = providerImageParams.output_format === 'gif';
        resolvedConfig = {
          ...resolvedConfig,
          count: Number(cfg.count) || 1,
          resolution: gifOutput || (flowImage && providerInfo.resolvedModel.toLowerCase()!=='banana-3-flow') ? null : resolution,
          ratio: gifOutput ? null : ratio,
          ...(flowImage ? {} : normalizeImageControls(rawImageControls)),
          ...(providerImageParams.complexity ? { complexity: providerImageParams.complexity } : {}),
          ...(providerImageParams.output_format ? { outputFormat: providerImageParams.output_format } : {}),
          ...(providerImageParams.frame_count ? { frameCount: providerImageParams.frame_count } : {}),
          ...(providerImageParams.frame_duration_ms ? { frameDurationMs: providerImageParams.frame_duration_ms } : {}),
          ...(providerImageParams.thinkingLevel ? { thinkingLevel: providerImageParams.thinkingLevel } : {}),
          ...(providerImageParams.background ? { background: providerImageParams.background } : {}),
          ...('web_search' in providerImageParams ? { webSearch: providerImageParams.web_search } : {}),
          size: cfg.size || null,
          retouch: cfg.isRetouchMode === true,
           loraProfiles: loraValidation.appliedProfiles,
          output: { folderPath: output.folderPath, filename: output.filename }
        };
      } else {
        resolvedConfig = {
          ...resolvedConfig,
          skill: cfg.skillTemplate ? resolveTemplateString(cfg.skillTemplate, data.fields, record).trim() : null
        };
      }

      return {
        rowId,
        ready: isGenerationPreviewReady(skipped, blockingReasons),
        skipped,
        reasons,
        blockingReasons,
        warnings,
        existing: !agentGenerationIsEmpty(field, existing),
        mediaCount: media.length,
        media,
        resolvedPrompt,
        resolvedConfig,
        mayCostMoney: providerInfo.provider?.provider !== 'comfyui'
      };
    });
    return {
      tableId,
      field: { id: field.id, name: field.name, type: field.type },
      mode,
      rows,
      summary: {
        requested: rows.length,
        ready: rows.filter(r => r.ready).length,
        skipped: rows.filter(r => r.skipped).length,
        blocked: rows.filter(r => !r.ready && !r.skipped).length,
        mayCostMoney: rows.some((row: any) => row.ready && row.mayCostMoney)
      }
    };
  };

  const runAgentGeneration = async (params: any) => {
    const preview = await previewAgentGeneration(params);
    const idempotencyKey = String(params?.idempotencyKey || '').trim();
    const storageKey = `hongs-agent-generation:${tableId}:${preview.field.id}:${idempotencyKey}`;
    const w = window as any;

    // First prefer durable media jobs. This survives Grid remounts inside the same app session.
    if (w.electronAPI?.listNetworkJobs) {
      try {
        const existingJobs = await w.electronAPI.listNetworkJobs();
        const matched = (Array.isArray(existingJobs) ? existingJobs : []).filter((job: any) =>
          job?.tableId === tableId && job?.fieldId === preview.field.id && job?.agentIdempotencyKey === idempotencyKey
        );
        if (matched.length > 0) {
          return {
            ...preview,
            idempotencyKey,
            batchId: matched[0]?.agentBatchId || null,
            idempotentReplay: true,
            jobs: matched.map((job: any) => ({ rowId: job.recordId, jobId: job.localJobId, phase: job.phase })),
            completedRows: [],
            failedRows: []
          };
        }
      } catch (_) {}
    }

    try {
      const cached = window.sessionStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.status === 'completed' && parsed?.data) return { ...parsed.data, idempotentReplay: true };
        if (parsed?.status === 'running' && Date.now() - Number(parsed.startedAt || 0) < 30 * 60 * 1000) {
          const err: any = new Error('The same idempotencyKey is already running in this session.');
          err.code = 'GENERATION_ALREADY_EXISTS';
          throw err;
        }
      }
    } catch (error: any) {
      if (error?.code) throw error;
    }

    const batchId = `batch_agent_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    try { window.sessionStorage.setItem(storageKey, JSON.stringify({ status: 'running', startedAt: Date.now(), batchId })); } catch (_) {}

    const field = data.fields.find(f => f.id === preview.field.id)!;
    const readyRows = preview.rows.filter((row: any) => row.ready);
    const jobs: any[] = [];
    const completedRows: any[] = [];
    const failedRows: any[] = [];

    // Phase 3 exploration deliberately serializes paid submissions. Existing UI batch generation
    // keeps its own concurrency behavior; Agent execution favors predictable ACK/idempotency first.
    for (const item of readyRows) {
      const record = agentSourceRecords.find(r => r.id === item.rowId);
      if (!record) continue;
      try {
        const value = await executeAIGenerateCell(record, field, { batchId, idempotencyKey });
        const networkJobs = Array.isArray(value)
          ? value.filter((entry: any) => entry && typeof entry === 'object' && entry.type === 'networkJob' && entry.jobId)
          : [];
        if (networkJobs.length > 0) {
          networkJobs.forEach((entry: any) => jobs.push({ rowId: record.id, jobId: entry.jobId, phase: 'queued' }));
        } else {
          completedRows.push({ rowId: record.id, value });
        }
      } catch (error: any) {
        failedRows.push({ rowId: record.id, code: error?.code || 'GENERATION_FAILED', message: error?.message || String(error) });
      }
    }

    const result = {
      ...preview,
      idempotencyKey,
      batchId,
      idempotentReplay: false,
      jobs,
      completedRows,
      failedRows,
      effects: { jobsCreated: jobs.length, rowsAffected: readyRows.length }
    };
    try { window.sessionStorage.setItem(storageKey, JSON.stringify({ status: 'completed', startedAt: Date.now(), data: result })); } catch (_) {}
    return result;
  };

  useEffect(() => {
    if (!onRegisterAgentGenerationApi) return;
    onRegisterAgentGenerationApi({
      tableId,
      getContext: getAgentInteractiveContext,
      queryRows: queryAgentRows,
      getGenerationCapabilities: getAgentGenerationCapabilities,
      preview: previewAgentGeneration,
      run: runAgentGeneration,
      listCropPresets: async () => ({ presets: await listSmartCropPresets() }),
      previewSmartCrop: previewAgentSmartCrop,
      applySmartCrop: applyAgentSmartCrop
    });
    return () => onRegisterAgentGenerationApi(null);
  }, [onRegisterAgentGenerationApi, data, allRecords, modelSettings, tableId, viewMode, activeCell, selectionStart, selectionEnd, extraSelectedCells, visibleFields, visibleRowsInfo]);

  const handleGenerateColumn = async (field: Field, targetRecordIds?: string[]) => {
    if (!field.prompt) {
      alert("Please configure a prompt for this Smart Text column first.");
      return;
    }
    
      const recordsToProcess = targetRecordIds ? data.records.filter(r => targetRecordIds.includes(r.id)) : data.records.filter(r => {
          let val = r[field.id];
          if (field.type === 'aiImage') return !val || (Array.isArray(val) && val.length === 0);
          return val === undefined || val === null || val === '';
      });
      
      let hasError = false;
      let lastErrorMessage = '';
      const MAX_CONCURRENT = 4;
      
      const processRecord = async (record: any) => {
          setGeneratingCells(prev => new Set(prev).add(`${record.id}-${field.id}`));
          try {
            await executeAIGenerateCell(record, field);
          } catch (err: any) {
            console.error("AI Generation failed for record:", record.id, err);
            hasError = true;
            lastErrorMessage = err.message;
          } finally {
            setGeneratingCells(prev => {
              const next = new Set(prev);
              next.delete(`${record.id}-${field.id}`);
              return next;
            });
          }
      };

      const queue = [...recordsToProcess];
      const activePromises = new Set<Promise<void>>();

      while(queue.length > 0 || activePromises.size > 0) {
          while (queue.length > 0 && activePromises.size < MAX_CONCURRENT) {
              const record = queue.shift()!;
              const promise = processRecord(record);
              activePromises.add(promise);
              promise.finally(() => activePromises.delete(promise));
              
              if (queue.length > 0) await new Promise(r => setTimeout(r, 150));
          }
          if (activePromises.size > 0) {
              await Promise.race(activePromises);
          }
      }
      
      if (hasError) {
        alert("Some AI Generation tasks failed. Last error: " + lastErrorMessage);
      }
  };
  

  const [runningWorkflowRows, setRunningWorkflowRows] = useState<Set<string>>(new Set());

  const handleRunWorkflow = async (targetRecordIds: string[]) => {
      const recordsToProcess = data.records.filter(r => targetRecordIds.includes(r.id));
      if (recordsToProcess.length === 0) return;
      
      const aiFields = data.fields.filter(f => f.type === 'aiText' || f.type === 'aiImage' || f.type === 'aiVideo');
      if (aiFields.length === 0) {
          alert(lang === 'en' ? "No Smart Text / AI Image columns found in the table." : "表格中没有智能文本/智能图片列。");
          return;
      }
      
      for (const originalRecord of recordsToProcess) {
          setRunningWorkflowRows(prev => new Set(prev).add(originalRecord.id));
          
          let currentRecord = { ...originalRecord };
          let rowFailed = false;
          for (const field of aiFields) {
              if (rowFailed) break; 
              
              if (!field.prompt) continue; 
              
              let val = currentRecord[field.id];
              let shouldGenerate = false;
              if (field.type === 'aiImage') {
                 shouldGenerate = (!val || (Array.isArray(val) && val.length === 0));
              } else {
                 shouldGenerate = (val === undefined || val === null || val === '');
              }
              
              if (!shouldGenerate) continue;

              let attempts = 0;
              let success = false;
              const isPaidMediaField = field.type === 'aiImage' || field.type === 'aiVideo';
              const maxAttempts = isPaidMediaField ? 1 : 2;
              
              while (attempts < maxAttempts && !success) {
                  attempts++;
                  try {
                      setGeneratingCells(prev => new Set(prev).add(`${currentRecord.id}-${field.id}`));
                      const generatedValue = await executeAIGenerateCell(currentRecord, field);
                      currentRecord[field.id] = generatedValue;
                      success = true;
                  } catch (err: any) {
                      console.error(`Workflow generation failed for record ${currentRecord.id}, field ${field.id}, attempt ${attempts}`, err);
                      if (attempts >= maxAttempts) {
                          rowFailed = true;
                      } else {
                          // Wait a bit before retry
                          await new Promise(r => setTimeout(r, 1000));
                      }
                  } finally {
                      setGeneratingCells(prev => {
                          const next = new Set(prev);
                          next.delete(`${currentRecord.id}-${field.id}`);
                          return next;
                      });
                  }
              }
          }
          
          setRunningWorkflowRows(prev => {
              const next = new Set(prev);
              next.delete(originalRecord.id);
              return next;
          });
      }
  };

  const totalTableWidth = visibleFields.reduce((acc, f) => acc + (f.width || 150), 0) + 64; // 64 for row corner

  let frozenColIndex = -1;
  if (data.frozenColId) {
    frozenColIndex = visibleFields.findIndex(f => f.id === data.frozenColId);
  }

  const isFrozen = visibleFields.map((f, i) => 
     i <= frozenColIndex || (data.individualFrozenColIds?.includes(f.id) || false)
  );

  const frozenLeftOffsets: (number | undefined)[] = [];
  const isFrozenLastArray: boolean[] = [];
  let currentLeft = 64; // Starting after the 64px row corner

  for (let i = 0; i < visibleFields.length; i++) {
    if (isFrozen[i]) {
      frozenLeftOffsets.push(currentLeft);
      currentLeft += visibleFields[i].width || 150;
      isFrozenLastArray.push(!isFrozen[i+1]);
    } else {
      frozenLeftOffsets.push(undefined);
      isFrozenLastArray.push(false);
    }
  }

  return (
    <div ref={scrollContainerRef} onScroll={handleScroll} className="flex-1 overflow-auto bg-white h-full" style={{ isolation: 'isolate', overflowAnchor: 'none' }}>
      {viewMode === 'gallery' ? (
        <React.Fragment key={tableId}><ImageReviewView tableId={tableId} data={data} lang={lang} onPreviewImage={setPreviewImage} gallerySettings={gallerySettings} onGallerySettingsChange={onGallerySettingsChange} groupConfig={groupConfig} foldedGroups={foldedGroups} onFoldedGroupsChange={onFoldedGroupsChange} /></React.Fragment>
      ) : (
      <table className="text-left" style={{ tableLayout: 'fixed', width: '100%', minWidth: totalTableWidth + 100, borderCollapse: 'separate', borderSpacing: 0 }}>
        <thead className="sticky top-0 z-40 bg-gray-50 text-sm">
          <tr>
            <th className="sticky top-0 left-0 bg-gray-50 border-r border-b border-gray-200 z-[45] p-0" style={{ width: 64, minWidth: 64, maxWidth: 64 }}>
              <div 
                 className="w-full justify-center flex items-center h-8 text-gray-400 border-t border-transparent cursor-pointer"
                 onClick={() => {
                   if (selectedRecordIds.size === data.records.length && data.records.length > 0) {
                     setSelectedRecordIds(new Set());
                   } else {
                     setSelectedRecordIds(new Set(data.records.map(r => r.id)));
                   }
                 }}
              >
                  {selectedRecordIds.size > 0 ? (
                    <input 
                      type="checkbox" 
                      className="w-3.5 h-3.5 text-blue-600 rounded border-gray-300 pointer-events-none" 
                      checked={selectedRecordIds.size === data.records.length}
                      ref={input => {
                        if (input) {
                          input.indeterminate = selectedRecordIds.size > 0 && selectedRecordIds.size < data.records.length;
                        }
                      }}
                      onChange={() => {}} 
                    />
                  ) : null}
              </div>
            </th>
            {visibleFields.map((field, colIdx) => (
              <HeaderCell 
                key={field.id} 
                colIdx={colIdx}
                totalCols={visibleFields.length}
                lang={lang}
                field={field} 
                onRename={(name) => onRenameField(field.id, name)} 
                onChangeType={(type) => onChangeFieldType(field.id, type)}
                onResize={(width) => onResizeCol(field.id, width)}
                onUpdateField={(updates) => onUpdateField(field.id, updates)}
                onGenerateColumn={() => handleGenerateColumn(field)}
                onDeleteField={() => onDeleteField?.(field.id)}
                onSortField={(dir) => onSortField?.(field.id, dir)}
                onFilterField={(operator, value) => onFilterField?.(field.id, operator, value)}
                frozenLeftOffset={frozenLeftOffsets[colIdx]}
                isFrozenLast={isFrozenLastArray[colIdx]}
                isIndividuallyFrozen={data.individualFrozenColIds?.includes(field.id)}
                isSelected={selectionBox ? colIdx >= selectionBox.minC && colIdx <= selectionBox.maxC && selectionBox.minR === 0 && selectionBox.maxR === data.records.length - 1 : false}
                sortDirection={sortConfig?.fieldId === field.id ? sortConfig.direction : undefined}
                filterRules={filterConfig?.filter(r => r.fieldId === field.id) || []}
                records={allRecords || data.records}
                onSelectCol={(e) => {
                   if (e.shiftKey && selectionStart) {
                      setSelectionEnd({ r: data.records.length - 1, c: colIdx });
                      setSelectionStart({ r: 0, c: selectionStart.c }); 
                   } else {
                      setSelectionStart({ r: 0, c: colIdx });
                      setSelectionEnd({ r: data.records.length - 1, c: colIdx });
                   }
                   setIsSelecting(false);
                }}
                allFields={data.fields}
                isDragged={draggedColId ? draggedColId.split(',').includes(field.id) : false}
                isDragOver={dragOverColId === field.id}
                onDragStart={(e) => handleDragStartCol(e, field.id)}
                onDragOver={(e) => {
                  if (draggedColId && !draggedColId.split(',').includes(field.id)) {
                    e.preventDefault();
                    if (dragOverColId !== field.id) setDragOverColId(field.id);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverColId === field.id) setDragOverColId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (draggedColId && !draggedColId.split(',').includes(field.id)) {
                    const sourceIds = draggedColId.split(',');
                    onReorderFields(sourceIds.length > 1 ? sourceIds : sourceIds[0], field.id);
                  }
                  setDraggedColId(null);
                  setDragOverColId(null);
                }}
                onDragEnd={() => { setDraggedColId(null); setDragOverColId(null); }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setColContextMenuState({ x: e.clientX, y: e.clientY, fieldId: field.id });
                }}
                modelSettings={modelSettings}
              />
            ))}
            <th className="bg-gray-50 border-r border-b border-gray-200 font-normal group cursor-pointer hover:bg-gray-100" style={{ width: 100, minWidth: 100, maxWidth: 100 }} onClick={onAddField}>
              <div className="flex items-center px-3 h-8 text-gray-500">
                <Plus className="w-4 h-4 mr-1" />
              </div>
            </th>
            <th className="bg-gray-50 border-b border-gray-200" style={{ width: 'auto' }}></th>
          </tr>
        </thead>
        
        {paddingTop > 0 && <tbody><tr><td colSpan={visibleFields.length + 2} style={{ height: paddingTop, padding: 0, border: 0, lineHeight: 0, fontSize: 0 }} /></tr></tbody>}
        {virtualItems.map((virtualRow) => {
             const index = visibleRowsInfo.indices[virtualRow.index];
             const record = data.records[index];
             const groupHeadersToRender: any[] = [];
             let isRowHidden = visibleRowsInfo.cacheMap.get(index)?.isRowHidden || false;
             let hiddenByLevel = -1;

             if (groupConfig && groupConfig.length > 0) {
                 let changedLevel = -1;
                 for (let level = 0; level < groupConfig.length; level++) {
                     const fieldId = groupConfig[level].fieldId;
                     const prevRecord = index > 0 ? data.records[index - 1] : null;
                     let val1 = prevRecord ? JSON.stringify(prevRecord[fieldId]) : null;
                     let val2 = JSON.stringify(record[fieldId]);
                     
                     if (changedLevel !== -1 || val1 !== val2) {
                         if (changedLevel === -1) changedLevel = level;
                     }

                     let key = '';
                     for (let i = 0; i <= level; i++) {
                         key += String(groupConfig[i].fieldId) + ':' + JSON.stringify(record[groupConfig[i].fieldId]) + '|';
                     }

                     if (changedLevel !== -1 && changedLevel <= level) {
                         // Render this header if an ancestor hasn't folded it
                         if (hiddenByLevel === -1 || level <= hiddenByLevel) {
                             const field = data.fields.find(f => f.id === fieldId);
                             groupHeadersToRender.push({ level, field, value: record[fieldId], groupKey: key });
                         }
                     }

                     if (foldedGroups?.includes(key)) {
                         isRowHidden = true;
                         if (hiddenByLevel === -1) hiddenByLevel = level;
                     }
                 }
             }

             return (
              <tbody key={record.id} data-index={virtualRow.index} className="text-[13px]">
                 {groupHeadersToRender.map((gh) => {
                    const isFolded = foldedGroups?.includes(gh.groupKey);
                    
                    let displayValue = gh.value;
                    if ((gh.field?.type === 'singleSelect' || gh.field?.type === 'multiSelect') && gh.field?.options) {
                      if (Array.isArray(gh.value)) {
                         displayValue = gh.value.map((v: any) => gh.field.options?.find((o: any) => o.id === v || o.name === v)?.name || v).join(', ');
                      } else {
                         displayValue = gh.field.options.find((o: any) => o.id === gh.value || o.name === gh.value)?.name || gh.value;
                      }
                    }

                    return (
                    <tr key={`gh-${record.id}-${gh.level}`} className="bg-gray-50 border-gray-200 cursor-pointer hover:bg-gray-100 transition-colors" onClick={() => {
                        const next = new Set(foldedGroups || []);
                        if (isFolded) next.delete(gh.groupKey);
                        else next.add(gh.groupKey);
                        onFoldedGroupsChange?.(Array.from(next));
                    }}>
                      <td colSpan={visibleFields.length + 2} className="p-0 select-none border-b border-gray-200">
                        <div className="sticky left-0 flex items-center h-[35px] text-[13px] font-medium text-gray-800 w-fit" style={{ paddingLeft: `${gh.level * 24 + 16}px` }}>
                          <ChevronDown className={`w-4 h-4 mr-1.5 text-gray-500 transition-transform ${isFolded ? '-rotate-90' : ''}`} />
                          <span className="text-gray-500 mr-1.5">{gh.field?.name}:</span>
                          <span>{displayValue == null || displayValue === '' || (Array.isArray(displayValue) && displayValue.length === 0) ? (lang === 'en' ? '(Empty)' : '(空)') : String(displayValue)}</span>
                        </div>
                      </td>
                    </tr>
                    );
                 })}
                 {!isRowHidden && (
                 <tr 
                   className={cn(
                     "group transition-colors",
                draggedRowId === record.id ? "opacity-50 bg-gray-100" : "",
                dragOverRowId === record.id ? "[&>td]:shadow-[inset_0_2px_0_#3b82f6]" : ""
              )}
              onDragOver={(e) => {
                if (draggedRowId) {
                  e.preventDefault();
                  if (dragOverRowId !== record.id) setDragOverRowId(record.id);
                }
              }}
              onDragLeave={() => {
                if (dragOverRowId === record.id) setDragOverRowId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (draggedRowId && draggedRowId !== record.id) {
                  onReorderRecords(draggedRowId, record.id);
                }
                setDraggedRowId(null);
                setDragOverRowId(null);
              }}
            >
              <td 
                className="sticky left-0 bg-white group-hover:bg-gray-50 border-r border-b border-gray-200 text-center text-gray-400 w-16 z-[35] transition-colors p-0 select-none cursor-grab active:cursor-grabbing relative"
                draggable
                onDragStart={(e) => handleDragStartRow(e, record.id)}
                onDragEnd={() => { setDraggedRowId(null); setDragOverRowId(null); }}
              >
                <div className={cn("flex items-center justify-center border-t border-transparent", heightClass)}>
                  <div 
                    className={cn("flex flex-1 items-center justify-center h-full cursor-pointer relative", selectedRecordIds.has(record.id) ? 'bg-blue-50/50' : '')} 
                    onClick={(e) => {
                      e.stopPropagation();
                      const newSet = new Set(selectedRecordIds);
                      if (e.shiftKey && lastSelectedRowIndex !== null && lastSelectedRowIndex !== index) {
                         const start = Math.min(lastSelectedRowIndex, index);
                         const end = Math.max(lastSelectedRowIndex, index);
                         for (let i = start; i <= end; i++) {
                             if (data.records[i]) {
                                 newSet.add(data.records[i].id);
                             }
                         }
                      } else {
                         if (newSet.has(record.id)) newSet.delete(record.id);
                         else newSet.add(record.id);
                         setLastSelectedRowIndex(index);
                      }
                      setSelectedRecordIds(newSet);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      let sel = new Set(selectedRecordIds);
                      if (!sel.has(record.id)) {
                         sel = new Set([record.id]);
                         setSelectedRecordIds(sel);
                      }
                      setContextMenuState({ x: e.clientX, y: e.clientY, recordId: record.id });
                      setInsertRowCount(Math.max(sel.size, 1));
                    }}
                  >
                    <span className={cn("group-hover:hidden", selectedRecordIds.has(record.id) || runningWorkflowRows.has(record.id) ? 'hidden' : '')}>{index + 1}</span>
                    {runningWorkflowRows.has(record.id) && !selectedRecordIds.has(record.id) && (
                       <Loader2 className="w-4 h-4 text-purple-500 animate-spin group-hover:hidden" />
                    )}
                    <div className={cn("items-center justify-center space-x-1 hidden group-hover:flex", (selectedRecordIds.has(record.id) || runningWorkflowRows.has(record.id)) ? '!flex' : '')}>
                      <input 
                        type="checkbox" 
                        checked={selectedRecordIds.has(record.id)}
                        onChange={() => {}}
                        className="w-3.5 h-3.5 text-blue-600 rounded border-gray-300 pointer-events-none" 
                      />
                      <GripVertical className="w-3.5 h-3.5 text-gray-300" />
                    </div>
                  </div>
                </div>
              </td>
              {visibleFields.map((field, colIdx) => {
                const isSelectedBox = (selectionBox 
                    ? index >= selectionBox.minR && index <= selectionBox.maxR && colIdx >= selectionBox.minC && colIdx <= selectionBox.maxC 
                    : false) || extraSelectedCells.some(c => c.r === index && c.c === colIdx);

                const isCutBox = cutBox
                    ? cutBox.cells.some(cell => cell.recordId === record.id && cell.fieldId === field.id)
                    : false;

                return (
                  <Cell
                    key={field.id}
                    tableId={tableId}
                    record={record}
                    field={field}
                    searchQuery={searchQuery}
                    isSearchMatch={searchMatchSet.has(`${record.id}-${field.id}`)}
                    isSearchMatchActive={activeSearchMatch?.recordId === record.id && activeSearchMatch?.fieldId === field.id}
                    isActive={activeCell?.recordId === record.id && activeCell?.fieldId === field.id}
                    forceEdit={forceEdit && activeCell?.recordId === record.id && activeCell?.fieldId === field.id}
                    isGeneratingCol={generatingCells.has(`${record.id}-${field.id}`)}
                    frozenLeftOffset={frozenLeftOffsets[colIdx]}
                    isFrozenLast={isFrozenLastArray[colIdx]}
                    onActivate={() => { setActiveCell({ recordId: record.id, fieldId: field.id }); setForceEdit(false); }}
                    onChange={(val) => onUpdateRecord(record.id, field.id, val)}
                    onBlur={() => { setActiveCell(null); setForceEdit(false); }}
                    onPreviewImage={setPreviewImage}
                    allFields={data.fields}
                    modelSettings={modelSettings}
                    heightClass={heightClass}
                    lang={lang}
                    globalAttachmentPropsMap={globalAttachmentPropsMap}
                    isLinked={!!data.cellLinks?.[`${record.id}-${field.id}`]}
                    isLinkedTop={!!data.cellLinks?.[`${record.id}-${field.id}`] && (index === 0 || data.cellLinks?.[`${data.records[index - 1].id}-${field.id}`] !== data.cellLinks?.[`${record.id}-${field.id}`])}
                    isLinkedBottom={!!data.cellLinks?.[`${record.id}-${field.id}`] && (index === data.records.length - 1 || data.cellLinks?.[`${data.records[index + 1].id}-${field.id}`] !== data.cellLinks?.[`${record.id}-${field.id}`])}
                    onUpdateField={(updates) => onUpdateField(field.id, updates)}
                    isSelectedBox={isSelectedBox}
                    isCutBox={isCutBox}
                    onBatchAIGenerate={() => {
                        let targetRecordIds = [record.id];
                        const { selectionBox: currentSelectionBox, extraSelectedCells: currentExtra } = gridStateRef.current;
                        if (currentSelectionBox || currentExtra.length > 0) {
                            const selectedRecordIds = new Set<string>();
                            if (currentSelectionBox) {
                                for(let r = currentSelectionBox.minR; r <= currentSelectionBox.maxR; r++) {
                                     if (colIdx >= currentSelectionBox.minC && colIdx <= currentSelectionBox.maxC) {
                                         selectedRecordIds.add(data.records[r].id);
                                     }
                                }
                            }
                            currentExtra.forEach(cell => {
                                if (cell.c === colIdx) selectedRecordIds.add(data.records[cell.r].id);
                            });
                            
                            if (selectedRecordIds.has(record.id)) {
                                targetRecordIds = Array.from(selectedRecordIds);
                            }
                        }
                        handleGenerateColumn(field, targetRecordIds);
                    }}
                    onMouseDown={(e: React.MouseEvent) => {
                       if (e.button === 2) return; // Ignore right-clicks, handled by onContextMenu

                       const { selectionStart: currentStart } = gridStateRef.current;
                       if (e.shiftKey && currentStart) {
                           setSelectionEnd({ r: index, c: colIdx });
                       } else if (e.ctrlKey || e.metaKey) {
                           setExtraSelectedCells(prev => {
                               const exists = prev.find(p => p.r === index && p.c === colIdx);
                               if (exists) return prev.filter(p => !(p.r === index && p.c === colIdx));
                               return [...prev, {r: index, c: colIdx}];
                           });
                       } else {
                           setIsSelecting(true);
                           setSelectionStart({ r: index, c: colIdx });
                           setSelectionEnd({ r: index, c: colIdx });
                           setExtraSelectedCells([]);
                       }
                    }}
                    onMouseEnter={() => {
                       if (gridStateRef.current.isSelecting) {
                          setSelectionEnd({ r: index, c: colIdx });
                       }
                    }}
                    onContextMenu={(e: React.MouseEvent) => {
                       e.preventDefault();
                       // If clicking outside current selection, set this cell as the only selected cell
                       if (!isSelectedBox) {
                          setIsSelecting(true);
                          setSelectionStart({ r: index, c: colIdx });
                          setSelectionEnd({ r: index, c: colIdx });
                          setExtraSelectedCells([]);
                       }
                       setCellContextMenuState({ x: e.clientX, y: e.clientY, layerId:(e.target as HTMLElement).closest<HTMLElement>("[data-layer-id]")?.dataset.layerId });
                    }}
                    onActivateNextRow={() => {
                       if (index < data.records.length - 1) {
                          setActiveCell({ recordId: data.records[index + 1].id, fieldId: field.id });
                          setForceEdit(true);
                       }
                    }}
                    recordPosition={Math.max(1, visibleRowsInfo.indices.indexOf(index) + 1)}
                    recordCount={visibleRowsInfo.indices.length}
                    largeTextOpenRequest={largeTextOpenRequest?.recordId === record.id && largeTextOpenRequest?.fieldId === field.id ? largeTextOpenRequest : undefined}
                    onConsumeLargeTextOpenRequest={() => setLargeTextOpenRequest(null)}
                    onNavigateLargeTextRow={(direction, currentValue, temporaryReferenceFieldId) => {
                       const currentVisiblePosition = visibleRowsInfo.indices.indexOf(index);
                       if (currentVisiblePosition < 0) return;
                       const nextVisiblePosition = currentVisiblePosition + direction;
                       if (nextVisiblePosition < 0 || nextVisiblePosition >= visibleRowsInfo.indices.length) return;
                       const nextDataIndex = visibleRowsInfo.indices[nextVisiblePosition];
                       const nextRecord = data.records[nextDataIndex];
                       if (!nextRecord) return;

                       onUpdateRecord(record.id, field.id, currentValue);
                       setActiveCell({ recordId: nextRecord.id, fieldId: field.id });
                       setForceEdit(false);
                       setLargeTextOpenRequest({ recordId: nextRecord.id, fieldId: field.id, temporaryReferenceFieldId });
                       rowVirtualizer.scrollToIndex(nextVisiblePosition, { align: 'auto' });
                    }}
                  />
                );
              })}
              <td className="border-b border-gray-200"></td>
              <td className="border-b border-gray-200"></td>
            </tr>
            )}
            </tbody>
            );
          })}
          {paddingBottom > 0 && <tbody><tr><td colSpan={visibleFields.length + 2} style={{ height: paddingBottom, padding: 0, border: 0, lineHeight: 0, fontSize: 0 }} /></tr></tbody>}
          {/* Add New Row Button */}
          <tbody>
          <tr>
            <td className="sticky left-0 bg-white group-hover:bg-gray-50 border-r border-b border-gray-200 text-center text-gray-400 z-[35] p-0 select-none transition-colors" style={{ width: 64, minWidth: 64, maxWidth: 64 }}>
              <div className={cn("flex items-center justify-center font-bold text-lg", heightClass)}>+</div>
            </td>
            <td colSpan={visibleFields.length + 2} className="border-b border-gray-200 bg-white hover:bg-gray-50 cursor-pointer transition-colors p-0" onClick={onAddRecord}>
              <div className={cn("flex items-center px-4 text-gray-500 hover:text-gray-700", heightClass)}>
                 {lang === 'en' ? "Tap to add a new record" : "点击添加新记录"}
              </div>
            </td>
          </tr>
          </tbody>
        
      </table>
      )}

      {previewImageState && previewImageState.items.length > 0 && (
          <ZoomableImage 
             item={previewImageState.items[previewImageState.currentIndex]}
             layerItems={previewImageState.items}
             versionOutput={()=>{
               const field=data.fields.find(f=>f.id===previewImageState.sourceFieldId);
               const record=latestSmartCropRecordsRef.current.find(r=>r.id===previewImageState.sourceRecordId);
               if(!field||!record)throw Error('当前行或列已变更，请重新打开预览');
               return field.type==='aiImage'?imageOutputConfig(field,data.fields,record):undefined;
             }}
             selectLayer={i=>setPreviewImageState(prev=>prev?{...prev,currentIndex:i}:null)}
             saveLayers={previewImageState.onUpdate ? (values,index)=>{
               const clean=values.map(stripPreviewOnlyProps);
               previewImageState.onUpdate?.(clean);
               setPreviewImageState({...previewImageState,currentIndex:index,items:clean.map((v:any)=>({...v,mappedUrl:toLocalPreviewUrl(v.url),refCells:previewImageState.items[0]?.refCells}))});
             }:undefined}
             onPrev={(e) => { e.stopPropagation(); handlePreviewPrev(); }}
             onNext={(e) => { e.stopPropagation(); handlePreviewNext(); }}
             onClose={() => setPreviewImageState(null)}
             username={username}
             lang={lang}
             sourceViewMode={previewImageState.sourceViewMode}
             itemInstanceKey={previewImageState.currentIndex}
             onUpdateItem={(newItem) => {
                const newItems = [...previewImageState.items];
                newItems[previewImageState.currentIndex] = newItem;
                setPreviewImageState({ ...previewImageState, items: newItems });
                if (previewImageState.onUpdate) {
                   const cleanedItems = newItems.map(stripPreviewOnlyProps);
                   previewImageState.onUpdate(cleanedItems);
                }
                if (previewImageState.sourceViewMode==='gallery' && newItem.layer && newItem.reviewOrigin) {
                   const {rowId,fieldId}=newItem.reviewOrigin;
                   const values=latestSmartCropRecordsRef.current.find(r=>r.id===rowId)?.[fieldId];
                   if (Array.isArray(values)) {
                      const index=values.findIndex(v=>v?.layer?.group===newItem.layer.group && v.layer.id===newItem.layer.id && v.url===newItem.url);
                      if(index>=0){
                         const prev=previewImageState.items[previewImageState.currentIndex];
                         const next=values.slice();
                         const updated={...values[index]};
                         for(const key of ['rating','annotations','status','cropData']){
                            if(newItem[key]!==prev[key] && (key!=='cropData'||newItem.layer.order>0))updated[key]=newItem[key];
                         }
                         next[index]=updated;
                         onUpdateRecord(rowId,fieldId,next);
                      }
                   }
                }
                if (!newItem.layer && onUpdateGlobalAttachment) {
                   const updatedProps = pickGlobalReviewProps(newItem);
                   if (newItem.url && Object.keys(updatedProps).length > 0) {
                       onUpdateGlobalAttachment(newItem.url, updatedProps);
                   }
                }
             }}
          />
      )}

      {contextMenuState && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setContextMenuState(null)} onContextMenu={(e) => { e.preventDefault(); setContextMenuState(null); }}></div>
          <div 
             className="fixed z-50 bg-white border border-gray-200 rounded shadow-lg py-1 min-w-[150px] text-sm text-gray-700"
             style={{
                ...(contextMenuState.y + 160 > window.innerHeight ? { bottom: window.innerHeight - contextMenuState.y, top: 'auto' } : { top: contextMenuState.y }),
                ...(typeof window !== 'undefined' && contextMenuState.x + 220 > window.innerWidth ? { right: Math.max(10, window.innerWidth - contextMenuState.x), left: 'auto' } : { left: Math.max(10, contextMenuState.x) })
             }}
          >
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between"
                onClick={() => {
                   if (contextMenuState.recordId && onInsertRecords) {
                      onInsertRecords(contextMenuState.recordId, 'above', insertRowCount);
                   }
                   setContextMenuState(null);
                }}
             >
                <div className="flex items-center">
                   <span className="mr-2 text-lg leading-none">↑</span>
                   {lang === 'en' ? 'Insert above' : '向上插入'}
                </div>
                <div className="flex items-center ml-4" onClick={(e) => e.stopPropagation()}>
                   <input 
                      type="number" min="1" 
                      className="w-12 text-center border border-gray-300 rounded mx-2 py-0.5" 
                      value={insertRowCount}
                      onChange={(e) => setInsertRowCount(Math.max(1, parseInt(e.target.value) || 1))}
                   />
                   {lang === 'en' ? 'row(s)' : '行'}
                </div>
             </button>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between"
                onClick={() => {
                   if (contextMenuState.recordId && onInsertRecords) {
                      onInsertRecords(contextMenuState.recordId, 'below', insertRowCount);
                   }
                   setContextMenuState(null);
                }}
             >
                <div className="flex items-center">
                   <span className="mr-2 text-lg leading-none">↓</span>
                   {lang === 'en' ? 'Insert below' : '向下插入'}
                </div>
                <div className="flex items-center ml-4" onClick={(e) => e.stopPropagation()}>
                   <input 
                      type="number" min="1" 
                      className="w-12 text-center border border-gray-300 rounded mx-2 py-0.5" 
                      value={insertRowCount}
                      onChange={(e) => setInsertRowCount(Math.max(1, parseInt(e.target.value) || 1))}
                   />
                   {lang === 'en' ? 'row(s)' : '行'}
                </div>
             </button>
             <div className="border-t border-gray-100 my-1"></div>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-purple-50 text-purple-600 transition-colors flex items-center"
                onClick={() => {
                   const idsObj = Array.from(selectedRecordIds).length > 0 ? Array.from(selectedRecordIds) : [contextMenuState.recordId!];
                   handleRunWorkflow(idsObj);
                   setContextMenuState(null);
                }}
             >
                <Sparkles className="w-4 h-4 mr-2" /> 
                {lang === 'en' ? `Run Workflow (${Math.max(selectedRecordIds.size, 1)})` : `运行智能生成 (${Math.max(selectedRecordIds.size, 1)})`}
             </button>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-red-50 text-red-600 transition-colors flex items-center"
                onClick={() => {
                   onDeleteRecords?.(Array.from(selectedRecordIds).length > 0 ? Array.from(selectedRecordIds) : [contextMenuState.recordId!]);
                   setSelectedRecordIds(new Set());
                   setContextMenuState(null);
                }}
             >
                <Trash2 className="w-4 h-4 mr-2" /> 
                {lang === 'en' ? `Delete ${Math.max(selectedRecordIds.size, 1)} row(s)` : `删除 ${Math.max(selectedRecordIds.size, 1)} 行`}
             </button>
          </div>
        </>
      )}

      {colContextMenuState && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setColContextMenuState(null)} onContextMenu={(e) => { e.preventDefault(); setColContextMenuState(null); }}></div>
          <div 
             className="fixed z-50 bg-white border border-gray-200 rounded shadow-lg py-1 min-w-[150px] whitespace-nowrap text-sm text-gray-700 w-max"
             style={{
                ...(colContextMenuState.y + 280 > window.innerHeight ? { bottom: window.innerHeight - colContextMenuState.y, top: 'auto' } : { top: colContextMenuState.y }),
                ...(typeof window !== 'undefined' && colContextMenuState.x + 260 > window.innerWidth ? { right: Math.max(10, window.innerWidth - colContextMenuState.x), left: 'auto' } : { left: Math.max(10, colContextMenuState.x) })
             }}
          >
             <div 
                className="relative w-full group/color"
                onMouseEnter={() => setShowColColorMenu(true)}
                onMouseLeave={() => setShowColColorMenu(false)}
             >
                <button className="w-full text-left px-4 py-2 hover:bg-gray-100 transition-colors flex items-center justify-between">
                   <div className="flex items-center">
                      <Palette className="w-4 h-4 mr-2" />
                      {lang === 'en' ? 'Set field title color' : '设置字段标题颜色'}
                   </div>
                   <ChevronRight className="w-4 h-4 text-gray-400 ml-4" />
                </button>
                {showColColorMenu && (
                   <div className={cn("absolute top-0 w-max bg-white border border-gray-200 rounded-lg shadow-lg p-3 z-50 cursor-auto", (typeof window !== 'undefined' && colContextMenuState.x > window.innerWidth / 2) ? "right-full mr-1" : "left-full ml-1")} onClick={(e) => e.stopPropagation()}>
                      <button 
                         className="flex items-center w-full px-2 py-1.5 hover:bg-gray-100 rounded text-sm text-gray-700 transition-colors mb-3"
                         onClick={() => {
                            if (colContextMenuState.fieldId && onUpdateField) {
                               onUpdateField(colContextMenuState.fieldId, { color: undefined });
                            }
                            setColContextMenuState(null);
                            setShowColColorMenu(false);
                         }}
                      >
                         <div className="w-4 h-4 border border-red-500 rounded-sm mr-2 flex items-center justify-center bg-white overflow-hidden relative">
                           <div className="absolute w-[18px] border-b border-red-500 -rotate-45" />
                         </div>
                         {lang === 'en' ? 'No fill color' : '无填充颜色'}
                      </button>
                      <div className="flex flex-col gap-1.5">
                         {FIELD_COLORS.map((row, i) => (
                           <div key={i} className="flex justify-between gap-1">
                             {row.map(color => {
                               const currentField = data.fields.find(f => f.id === colContextMenuState.fieldId);
                               const isActive = currentField?.color === color;
                               return (
                                 <button 
                                   key={color}
                                   className={cn("w-5 h-5 rounded-sm hover:scale-110 transition-all", isActive ? "ring-2 ring-blue-500 ring-offset-1 scale-110 border-white border z-10" : "shadow-sm")}
                                   style={{ backgroundColor: color }}
                                   onClick={() => {
                                      if (colContextMenuState.fieldId && onUpdateField) {
                                         onUpdateField(colContextMenuState.fieldId, { color });
                                      }
                                      setColContextMenuState(null);
                                      setShowColColorMenu(false);
                                   }}
                                 />
                               );
                             })}
                           </div>
                         ))}
                      </div>
                   </div>
                )}
             </div>
             <div className="border-t border-gray-100 my-1"></div>
             
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between"
                onClick={() => {
                   if (colContextMenuState.fieldId && onInsertField) {
                      const idx = data.fields.findIndex(f => f.id === colContextMenuState.fieldId);
                      if (idx >= 0) onInsertField(idx, insertColCount);
                   }
                   setColContextMenuState(null);
                }}
             >
                <div className="flex items-center">
                   <span className="mr-2 text-lg leading-none">←</span>
                   {lang === 'en' ? 'Insert left' : '向左插入'}
                </div>
                <div className="flex items-center ml-4" onClick={(e) => e.stopPropagation()}>
                   <input 
                      type="number" min="1" 
                      className="w-12 text-center border border-gray-300 rounded mx-2 py-0.5" 
                      value={insertColCount}
                      onChange={(e) => setInsertColCount(Math.max(1, parseInt(e.target.value) || 1))}
                   />
                   {lang === 'en' ? 'col(s)' : '列'}
                </div>
             </button>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between"
                onClick={() => {
                   if (colContextMenuState.fieldId && onInsertField) {
                      const idx = data.fields.findIndex(f => f.id === colContextMenuState.fieldId);
                      if (idx >= 0) onInsertField(idx + 1, insertColCount);
                   }
                   setColContextMenuState(null);
                }}
             >
                <div className="flex items-center">
                   <span className="mr-2 text-lg leading-none">→</span>
                   {lang === 'en' ? 'Insert right' : '向右插入'}
                </div>
                <div className="flex items-center ml-4" onClick={(e) => e.stopPropagation()}>
                   <input 
                      type="number" min="1" 
                      className="w-12 text-center border border-gray-300 rounded mx-2 py-0.5" 
                      value={insertColCount}
                      onChange={(e) => setInsertColCount(Math.max(1, parseInt(e.target.value) || 1))}
                   />
                   {lang === 'en' ? 'col(s)' : '列'}
                </div>
             </button>
             {onFreezeColumn && (
                <button 
                   className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center"
                   onClick={() => {
                      if (data.frozenColId === colContextMenuState.fieldId) {
                         onFreezeColumn(null); // Unfreeze
                      } else {
                         onFreezeColumn(colContextMenuState.fieldId || null);
                      }
                      setColContextMenuState(null);
                   }}
                >
                   {data.frozenColId === colContextMenuState.fieldId 
                     ? (lang === 'en' ? 'Unfreeze column' : '取消冻结') 
                     : (lang === 'en' ? 'Freeze up to this column' : '冻结至此列')
                   }
                </button>
             )}
             {onIndividualFreezeColumn && (
                <button 
                   className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center"
                   onClick={() => {
                      onIndividualFreezeColumn(colContextMenuState.fieldId || '');
                      setColContextMenuState(null);
                   }}
                >
                   {data.individualFrozenColIds?.includes(colContextMenuState.fieldId || '')
                     ? (lang === 'en' ? 'Unfreeze individually' : '取消单独冻结')
                     : (lang === 'en' ? 'Freeze individually' : '单独冻结此列')
                   }
                </button>
             )}
             <div className="border-t border-gray-100 my-1"></div>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center"
                onClick={() => {
                   if (colContextMenuState.fieldId && onDuplicateField) {
                      onDuplicateField(colContextMenuState.fieldId);
                   }
                   setColContextMenuState(null);
                }}
             >
                <Copy className="w-4 h-4 mr-2" />
                {lang === 'en' ? 'Duplicate field' : '复制字段'}
             </button>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center"
                onClick={() => {
                   if (colContextMenuState.fieldId) {
                      const field = data.fields.find(f => f.id === colContextMenuState.fieldId);
                      if (field) {
                         const attr = {
                            type: field.type,
                            options: field.options,
                            prompt: field.prompt,
                            refFields: field.refFields,
                            aiTextConfig: field.aiTextConfig,
                            aiImageConfig: field.aiImageConfig,
                            aiVideoConfig: field.aiVideoConfig,
                            color: field.color
                         };
                         const str = JSON.stringify(attr);
                         localStorage.setItem('copiedFieldAttr', str);
                         setCopiedFieldAttrStr(str);
                      }
                   }
                   setColContextMenuState(null);
                }}
             >
                <ClipboardCopy className="w-4 h-4 mr-2" />
                {lang === 'en' ? 'Copy field properties' : '复制字段属性'}
             </button>
             <button 
                className={cn("w-full text-left px-4 py-2 transition-colors flex items-center", copiedFieldAttrStr ? "hover:bg-blue-50" : "opacity-30 cursor-not-allowed")}
                onClick={() => {
                   if (!copiedFieldAttrStr) return;
                   if (colContextMenuState.fieldId && onUpdateField) {
                      try {
                         const attr = JSON.parse(copiedFieldAttrStr);
                         onUpdateField(colContextMenuState.fieldId, attr);
                      } catch (e) {}
                   }
                   setColContextMenuState(null);
                }}
                disabled={!copiedFieldAttrStr}
             >
                <ClipboardPaste className="w-4 h-4 mr-2" />
                {lang === 'en' ? 'Paste field properties' : '粘贴字段属性'}
             </button>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center"
                onClick={() => {
                   if (colContextMenuState.fieldId && onUpdateField) {
                      let idsToHide = [colContextMenuState.fieldId];
                      if (selectionBox && selectionBox.minR === 0 && selectionBox.maxR === data.records.length - 1) {
                         const selectedIds = [];
                         let isIdInSelection = false;
                         for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                            const fieldId = visibleFields[c].id;
                            selectedIds.push(fieldId);
                            if (fieldId === colContextMenuState.fieldId) isIdInSelection = true;
                         }
                         if (isIdInSelection && selectedIds.length > 1) {
                            idsToHide = selectedIds;
                         }
                      }
                      idsToHide.forEach(id => onUpdateField(id, { hidden: true }));
                   }
                   setColContextMenuState(null);
                }}
             >
                <EyeOff className="w-4 h-4 mr-2" />
                {lang === 'en' ? 'Hide field' : '隐藏字段'}
             </button>
             <button 
                className="w-full text-left px-4 py-2 hover:bg-red-50 text-red-600 transition-colors flex items-center"
                onClick={() => {
                   if (colContextMenuState.fieldId && onDeleteField) {
                      let idsToDelete = [colContextMenuState.fieldId];
                      if (selectionBox && selectionBox.minR === 0 && selectionBox.maxR === data.records.length - 1) {
                         const selectedIds = [];
                         let isIdInSelection = false;
                         for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                            const fieldId = visibleFields[c].id;
                            selectedIds.push(fieldId);
                            if (fieldId === colContextMenuState.fieldId) isIdInSelection = true;
                         }
                         if (isIdInSelection && selectedIds.length > 1) {
                            idsToDelete = selectedIds;
                         }
                      }
                      idsToDelete.forEach(id => onDeleteField(id));
                      setSelectionStart(null);
                      setSelectionEnd(null);
                   }
                   setColContextMenuState(null);
                }}
             >
                <Trash2 className="w-4 h-4 mr-2" /> 
                {lang === 'en' ? 'Delete column' : '删除列'}
             </button>
          </div>
        </>
      )}

      {smartCropStatus && (
        <div
          className={cn(
            "fixed bottom-6 right-6 z-[90] flex max-w-[420px] items-start gap-3 rounded-xl border bg-white px-4 py-3 shadow-xl",
            smartCropStatus.kind === 'error' ? "border-red-200" : smartCropStatus.kind === 'success' ? "border-emerald-200" : "border-blue-200"
          )}
          role="status"
          aria-live="polite"
        >
          {smartCropStatus.kind === 'running' ? (
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-blue-600" />
          ) : smartCropStatus.kind === 'success' ? (
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <X className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          )}
          <div className="min-w-0 text-sm leading-5 text-gray-700">{smartCropStatus.message}</div>
          {smartCropStatus.kind !== 'running' && (
            <button
              className="ml-1 shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              onClick={() => setSmartCropStatus(null)}
              aria-label={lang === 'en' ? 'Close' : '关闭'}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {cellContextMenuState && (() => {
        const isVerticalSelection = selectionBox && selectionBox.maxR > selectionBox.minR && selectionBox.minC === selectionBox.maxC && extraSelectedCells.length === 0;
        
        let hasAnyLink = false;
        const allSelectedCellsList = [];
        if (selectionBox) {
            for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
                for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                    allSelectedCellsList.push({r, c});
                }
            }
        }
        extraSelectedCells.forEach(cell => allSelectedCellsList.push(cell));

        if (allSelectedCellsList.length === 0 && activeCell) {
            const r = data.records.findIndex(rec => rec.id === activeCell.recordId);
            const c = visibleFields.findIndex(f => f.id === activeCell.fieldId);
            if (r >= 0 && c >= 0) allSelectedCellsList.push({r, c});
        }

        for (const cell of allSelectedCellsList) {
            const recordId = data.records[cell.r]?.id;
            const fieldId = visibleFields[cell.c]?.id;
            if (recordId && fieldId && data.cellLinks?.[`${recordId}-${fieldId}`]) {
                hasAnyLink = true;
                break;
            }
        }
        const selectedSmartCropTargets = collectSmartCropTargets(allSelectedCellsList);
        const selectedCropDataCount = selectedSmartCropTargets.filter(target => (
          target.item && typeof target.item === 'object' && Object.prototype.hasOwnProperty.call(target.item, 'cropData')
        )).length;
        const groupedSmartCropPresets = smartCropPresets.reduce<Record<string, SmartCropPreset[]>>((groups, preset) => {
          (groups[preset.group] ||= []).push(preset);
          return groups;
        }, {});
        const smartCropSubmenuMaxHeight = Math.max(180, Math.min(520, window.innerHeight - 24));
        const smartCropSubmenuOpensUp = cellContextMenuState.y > window.innerHeight / 2;
        const smartCropSubmenuOpensLeft = cellContextMenuState.x + 220 + 260 > window.innerWidth - 12;
        
        return (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setCellContextMenuState(null)} onContextMenu={(e) => { e.preventDefault(); setCellContextMenuState(null); }}></div>
          <div 
             className="fixed z-50 w-[220px] bg-white border border-gray-200 rounded-lg shadow-xl py-1 text-sm text-gray-700"
             style={{
                ...(cellContextMenuState.y + 200 > window.innerHeight ? { bottom: window.innerHeight - cellContextMenuState.y, top: 'auto' } : { top: cellContextMenuState.y }),
                ...(typeof window !== 'undefined' && cellContextMenuState.x + 220 > window.innerWidth ? { right: Math.max(10, window.innerWidth - cellContextMenuState.x), left: 'auto' } : { left: Math.max(10, cellContextMenuState.x) })
             }}
          >
             {isVerticalSelection && onUpdateCellLinks && (
                <button 
                   className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between pointer-events-auto text-blue-600 hover:text-blue-700 border-b border-gray-100"
                   onClick={() => {
                      const newLinks = { ...(data.cellLinks || {}) };
                      const groupId = `group_${Date.now()}`;
                      const updates = [];
                      const fieldId = visibleFields[selectionBox!.minC]?.id;
                      const masterValue = data.records[selectionBox!.minR][fieldId];
                      
                      for (let r = selectionBox!.minR; r <= selectionBox!.maxR; r++) {
                          const recordId = data.records[r]?.id;
                          if (recordId && fieldId) {
                             newLinks[`${recordId}-${fieldId}`] = groupId;
                             if (r > selectionBox!.minR) {
                               updates.push({ recordId, fieldId, value: masterValue });
                             }
                          }
                      }
                      onUpdateCellLinks(newLinks);
                      if (updates.length > 0 && onUpdateRecordsBatch) {
                        onUpdateRecordsBatch(updates);
                      }
                      setCellContextMenuState(null);
                   }}
                >
                   <div className="flex items-center">
                      <Link className="w-4 h-4 mr-2" />
                      {lang === 'en' ? 'Link cells' : '联动所选单元格'}
                   </div>
                </button>
             )}
             
             {hasAnyLink && onUpdateCellLinks && (
                <button 
                   className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between pointer-events-auto text-blue-600 hover:text-blue-700 border-b border-gray-100"
                   onClick={() => {
                      const newLinks = { ...(data.cellLinks || {}) };
                      for (const cell of allSelectedCellsList) {
                          const recordId = data.records[cell.r]?.id;
                          const fieldId = visibleFields[cell.c]?.id;
                          if (recordId && fieldId) {
                             delete newLinks[`${recordId}-${fieldId}`];
                          }
                      }
                      onUpdateCellLinks(newLinks);
                      setCellContextMenuState(null);
                   }}
                >
                   <div className="flex items-center">
                      <Unlink className="w-4 h-4 mr-2" />
                      {lang === 'en' ? 'Unlink cells' : '取消联动'}
                   </div>
                </button>
             )}

             <button 
                className="w-full text-left px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between pointer-events-auto text-blue-600 hover:text-blue-700 border-b border-gray-100"
                onClick={() => {
                   const allSelectedCells = new Set<string>();
                   if (selectionBox) {
                      for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
                         for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                            allSelectedCells.add(`${r},${c}`);
                         }
                      }
                   }
                   extraSelectedCells.forEach(cell => allSelectedCells.add(`${cell.r},${cell.c}`));
                   
                   if (allSelectedCells.size === 0 && activeCell) {
                      const r = data.records.findIndex(rec => rec.id === activeCell.recordId);
                      const c = visibleFields.findIndex(f => f.id === activeCell.fieldId);
                      if (r >= 0 && c >= 0) {
                         allSelectedCells.add(`${r},${c}`);
                      }
                   }

                   if (allSelectedCells.size === 0) {
                      setCellContextMenuState(null);
                      return;
                   }

                   setShowBatchDownloadDialog(allSelectedCells);
                   setCellContextMenuState(null);
                }}
             >
                <div className="flex items-center">
                   <Download className="w-4 h-4 mr-2" />
                   {lang === 'en' ? 'Batch Export Attachments' : '批量打包/导出附件'}
                </div>
             </button>

             {selectedSmartCropTargets.length > 0 && (
               <div className="group/smartcrop">
                 <button
                   className="w-full px-4 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between text-gray-700"
                   disabled={smartCropBusy}
                 >
                   <span className="flex min-w-0 items-center">
                     <Crop className="mr-2 h-4 w-4 shrink-0 text-blue-600" />
                     <span>{lang === 'en' ? 'Smart crop' : '智能裁切'}</span>
                     <span className="ml-2 rounded-full bg-gray-100 px-1.5 text-[11px] text-gray-500">{selectedSmartCropTargets.length}</span>
                   </span>
                   <ChevronRight className="h-4 w-4 text-gray-400" />
                 </button>
                 <div
                   className={cn(
                     "absolute z-[60] hidden w-[260px] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-xl group-hover/smartcrop:block",
                     smartCropSubmenuOpensUp ? "bottom-0" : "top-0",
                     smartCropSubmenuOpensLeft ? "right-[calc(100%-1px)]" : "left-[calc(100%-1px)]"
                   )}
                   style={{ maxHeight: smartCropSubmenuMaxHeight }}
                 >
                   {(Object.entries(groupedSmartCropPresets) as Array<[string, SmartCropPreset[]]>).map(([group, presets]) => (
                     <div key={group} className="py-1 first:pt-0">
                       <div className="px-3 py-1 text-[11px] font-medium text-gray-400">{group}</div>
                       {presets.map(preset => (
                         <button
                           key={preset.id}
                           disabled={smartCropBusy}
                           className="w-full truncate px-3 py-2 text-left text-gray-700 transition-colors hover:bg-blue-50 disabled:opacity-50"
                           title={preset.description}
                           onClick={() => applySmartCropToCells(allSelectedCellsList, preset.id)}
                         >
                           {preset.label}
                         </button>
                       ))}
                     </div>
                   ))}
                 </div>
               </div>
             )}

             {selectedCropDataCount > 0 && (
               <button
                 disabled={smartCropBusy}
                 className="flex w-full items-center px-4 py-2 text-left text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                 onClick={() => {
                   const changes = selectedSmartCropTargets.map(target => ({ ...target, cropData: null, warnings: [] }));
                   const updates = buildSmartCropCellUpdates(changes as any, data.records).map(update => ({
                     ...update,
                     value: normalizeSmartCropItems(update.value).map(item => {
                       if (!item || typeof item !== 'object') return item;
                       const { cropData, ...rest } = item;
                       return rest;
                     })
                   }));
                   if (updates.length && onUpdateRecordsBatch) onUpdateRecordsBatch(updates);
                   setCellContextMenuState(null);
                   showSmartCropStatus('success', '已清除所选图片的裁切', true);
                 }}
               >
                 <svg className="mr-2 h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                   <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                   <path d="M2 6h14a2 2 0 0 1 2 2v14" />
                   <path d="m7 7 10 10" />
                 </svg>
                 <span>{lang === 'en' ? 'Clear selected crops' : '清除所选裁切'}</span>
               </button>
             )}

             <button 
                className="w-full text-left px-4 py-2 hover:bg-red-50 transition-colors flex items-center justify-between pointer-events-auto text-red-600 hover:text-red-700"
                onClick={() => {
                   const allSelectedCells = new Set<string>();
                   if (selectionBox) {
                      for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
                         for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                            allSelectedCells.add(`${r},${c}`);
                         }
                      }
                   }
                   extraSelectedCells.forEach(cell => allSelectedCells.add(`${cell.r},${cell.c}`));
                   
                   if (allSelectedCells.size === 0 && activeCell) {
                      const r = data.records.findIndex(rec => rec.id === activeCell.recordId);
                      const c = visibleFields.findIndex(f => f.id === activeCell.fieldId);
                      if (r >= 0 && c >= 0) {
                         allSelectedCells.add(`${r},${c}`);
                      }
                   }

                   if (allSelectedCells.size === 0) {
                      setCellContextMenuState(null);
                      return;
                   }

                   setShowClearAnnotationsConfirm(true);
                   setCellContextMenuState(null);
                }}
             >
                <div className="flex items-center">
                   <Trash2 className="w-4 h-4 mr-2" />
                   {lang === 'en' ? 'Clear Revisions' : '清除全部标注'}
                </div>
             </button>
          </div>
        </>
      ) })()}

      {showBatchDownloadDialog && (
         <BatchDownloadPopup
            selectedCells={showBatchDownloadDialog}
            data={data}
            visibleFields={visibleFields}
            lang={lang}
            onClose={() => setShowBatchDownloadDialog(null)}
            triggerDownload={triggerDownload}
            globalAttachmentPropsMap={globalAttachmentPropsMap}
         />
      )}

      {showClearAnnotationsConfirm && createPortal(
        <div className="fixed inset-0 z-[999999] flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-xl font-semibold mb-4">{lang === 'en' ? 'Clear Revisions' : '清除全部标注'}</h2>
            <p className="text-gray-600 mb-6">{lang === 'en' ? 'Are you sure you want to clear all markings for the selected cells?' : '确定要清除所选单元格的全部标注吗？'}</p>
            <div className="flex justify-end space-x-3">
              <button 
                onClick={() => setShowClearAnnotationsConfirm(false)}
                className="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 transition-colors"
              >
                {lang === 'en' ? 'Cancel' : '取消'}
              </button>
              <button 
                onClick={() => {
                   const allSelectedCells = new Set<string>();
                   if (selectionBox) {
                      for (let r = selectionBox.minR; r <= selectionBox.maxR; r++) {
                         for (let c = selectionBox.minC; c <= selectionBox.maxC; c++) {
                            allSelectedCells.add(`${r},${c}`);
                         }
                      }
                   }
                   extraSelectedCells.forEach(cell => allSelectedCells.add(`${cell.r},${cell.c}`));
                   
                   if (allSelectedCells.size === 0 && activeCell) {
                      const r = data.records.findIndex(rec => rec.id === activeCell.recordId);
                      const c = visibleFields.findIndex(f => f.id === activeCell.fieldId);
                      if (r >= 0 && c >= 0) {
                         allSelectedCells.add(`${r},${c}`);
                      }
                   }

                   const selectedArr = Array.from(allSelectedCells).map(s => { const [r, c] = s.split(','); return { r: parseInt(r), c: parseInt(c) }; });
                   
                   const uniqueImageUrls = new Set<string>();

                   selectedArr.forEach(({r, c}) => {
                      const record = data.records[r];
                      const field = visibleFields[c];
                      if (!record || !field) return;
                      const val = record[field.id];
                      
                      if ((field.type === 'aiImage' || field.type === 'aiVideo' || field.type === 'attachment') && val) {
                         let items: any[] = [];
                         if (Array.isArray(val)) items = val;
                         else if (typeof val === 'string' && val.trim() !== '') items = val.split(',').map(s => ({ url: s.trim() }));
                         else if (typeof val === 'object' && val !== null) items = [val];
                         
                         items.forEach(i => {
                             const u = typeof i === 'string' ? i : i.url;
                             if (u) uniqueImageUrls.add(u);
                         });
                      }
                   });
                   
                   if (onUpdateGlobalAttachment) {
                        Array.from(uniqueImageUrls).forEach(url => {
                            onUpdateGlobalAttachment(url, { annotations: undefined, status: 'unannotated', rating: 0 });
                        });
                   }

                   setShowClearAnnotationsConfirm(false);
                }}
                className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
              >
                {lang === 'en' ? 'Confirm' : '确定'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

interface HeaderCellProps {
  key?: React.Key;
  field: Field;
  colIdx: number;
  totalCols: number;
  onRename: (name: string) => void;
  onChangeType: (type: FieldType) => void;
  onResize: (width: number) => void;
  onUpdateField: (updates: Partial<Field>) => void;
  onGenerateColumn: () => void;
  onDeleteField: () => void;
  onSortField: (dir: 'asc'|'desc'|null) => void;
  onFilterField: (operator: string, value: any) => void;
  sortDirection?: 'asc' | 'desc';
  filterRules?: any[];
  records: BaseRecord[];
  onSelectCol: (e: React.MouseEvent) => void;
  allFields: Field[];
  isDragged: boolean;
  isDragOver: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  frozenLeftOffset?: number;
  isFrozenLast?: boolean;
  isIndividuallyFrozen?: boolean;
  isSelected?: boolean;
  modelSettings: any;
  lang?: 'en' | 'zh';
  globalAttachmentPropsMap?: Map<string, AttachmentReviewProps>;
}

const FIELD_COLORS = [
  ['#f1f5f9', '#dbeafe', '#e0f2fe', '#ccfbf1', '#dcfce3', '#fef3c7', '#ffedd5', '#fee2e2', '#fce7f3', '#f3e8ff'],
  ['#e2e8f0', '#bfdbfe', '#bae6fd', '#99f6e4', '#bbf7d0', '#fde68a', '#fed7aa', '#fecaca', '#fbcfe8', '#e9d5ff'],
  ['#94a3b8', '#60a5fa', '#38bdf8', '#2dd4bf', '#4ade80', '#facc15', '#fb923c', '#f87171', '#f472b6', '#c084fc'],
  ['#475569', '#3b82f6', '#0ea5e9', '#0d9488', '#16a34a', '#eab308', '#f59e0b', '#dc2626', '#db2777', '#a855f7'],
  ['#1e293b', '#2563eb', '#0284c7', '#0f766e', '#15803d', '#ca8a04', '#d97706', '#b91c1c', '#be185d', '#7e22ce']
];

const FIELD_TYPES: { type: FieldType, label: string, labelZh: string }[] = [
  { type: 'text', label: 'Text', labelZh: '文本' },
  { type: 'number', label: 'Number', labelZh: '数字' },
  { type: 'singleSelect', label: 'Single Select', labelZh: '单选标签' },
  { type: 'multiSelect', label: 'Multi Select', labelZh: '多选标签' },
  { type: 'date', label: 'Date', labelZh: '日期' },
  { type: 'checkbox', label: 'Checkbox', labelZh: '复选框' },
  { type: 'person', label: 'Person', labelZh: '人员' },
  { type: 'url', label: 'URL', labelZh: '链接' },
  { type: 'attachment', label: 'Attachment', labelZh: '附件' },
  { type: 'formula', label: 'Formula', labelZh: '公式' },
  { type: 'rating', label: 'Rating', labelZh: '评分' },
  { type: 'aiText', label: 'Smart Text', labelZh: '智能文本' },
  { type: 'aiImage', label: 'AI Image', labelZh: '智能图片' },
  { type: 'aiVideo', label: 'AI Video', labelZh: '智能视频' },
];

function HeaderCell({ 
  field, colIdx, totalCols, onRename, onChangeType, onResize, onUpdateField, onGenerateColumn, onDeleteField, onSortField, onFilterField, sortDirection, filterRules, records, onSelectCol, allFields,
  isDragged, isDragOver, onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd, onContextMenu, frozenLeftOffset, isFrozenLast, isIndividuallyFrozen, isSelected, modelSettings, lang = 'zh'
}: HeaderCellProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showActionMenu, setShowActionMenu] = useState(false);
  const [colFilterSearch, setColFilterSearch] = useState('');
  const [isTypeExpanded, setIsTypeExpanded] = useState(true);
  
  const { distinctValues, valueCounts, emptyCount } = useMemo(() => {
     if (!showActionMenu) return { distinctValues: [], valueCounts: new Map<string, number>(), emptyCount: 0 };
     const vals = new Set<string>();
     const counts = new Map<string, number>();
     let emptyCt = 0;
     records.forEach(r => {
        let aiVal = resolveFieldValueForAI(r[field.id], field, r, allFields);
        let extracted: string[] = [];
        if (Array.isArray(aiVal)) {
            extracted = aiVal.map(v => String(v?.name || v?.url || v || '')).filter(Boolean);
        } else if (typeof aiVal === 'object') {
            extracted = [JSON.stringify(aiVal)];
        } else {
            const s = String(aiVal || '').trim();
            if (s) extracted = [s];
        }

        if (extracted.length === 0) {
            emptyCt++;
        } else {
            extracted.forEach(s => {
                vals.add(s);
                counts.set(s, (counts.get(s) || 0) + 1);
            });
        }
     });
     return { distinctValues: Array.from(vals).sort(), valueCounts: counts, emptyCount: emptyCt };
  }, [showActionMenu, records, field, allFields]);

  const hasAnyRule = filterRules?.find(r => r.operator === 'has_any');
  const containsRule = filterRules?.find(r => r.operator === 'contains');
  
  const initialSelected = useMemo(() => {
     if (hasAnyRule) return new Set<string>(hasAnyRule.value);
     const all = new Set<string>(distinctValues);
     if (emptyCount > 0) all.add('__EMPTY__');
     return all;
  }, [hasAnyRule, distinctValues, emptyCount]);

  const [draftSelectedValues, setDraftSelectedValues] = useState<Set<string>>(new Set());

  const handleUpdateFilter = (newSelected: Set<string>) => {
      setDraftSelectedValues(newSelected);
      if (newSelected.size === distinctValues.length + (emptyCount > 0 ? 1 : 0) || newSelected.size === 0) {
          onFilterField('clear_all', '');
      } else {
          onFilterField('has_any', Array.from(newSelected));
      }
  };

  useEffect(() => {
      if (showActionMenu) {
          setDraftSelectedValues(initialSelected);
          setColFilterSearch('');
      }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showActionMenu]);

  const [draftPrompt, setDraftPrompt] = useState(field.prompt || '');
  const [draftRefs, setDraftRefs] = useState<string[]>(field.refFields || []);
  const [draftAiImageConfig, setDraftAiImageConfig] = useState(field.aiImageConfig || { count: 1, size: '1024x1024' });
  const [registeredComfyUIWorkflows, setRegisteredComfyUIWorkflows] = useState<any[]>([]);
  const configuredImageModel = draftAiImageConfig.modelTemplate || parseProviderDisplayModels(getEnabledProviders(modelSettings?.image)[0])[0] || '';
  const isReferencedImageModel = hasFieldReference(draftAiImageConfig.modelTemplate);
  const isLegacyConsistencyModel = /^qwen-image-2\.1-consistency-local$/i.test(configuredImageModel);
  const isQwenFaceConfig = /^qwen-image-2\.1-face(?:-local)?$/i.test(configuredImageModel);
  const isQwenImageConfig = /^qwen-image-2\.1(?:-local|-transparent-local|-consistency-local|-face(?:-local)?)?$/i.test(configuredImageModel);
  const supportsQwenLoraProfiles = !isReferencedImageModel && isQwenImageConfig && !isQwenFaceConfig;
  const isConsistencyEnabled = isLegacyConsistencyModel || (draftAiImageConfig.loraProfiles || []).includes('consistency');
  const registeredImageWorkflow = registeredComfyUIWorkflows.find(workflow => (
    [workflow.id, ...(workflow.aliases || [])]
      .some(name => String(name).trim().toLowerCase() === configuredImageModel.trim().toLowerCase())
  ));
  const qwenFunctionalLoraOptions: Array<{ id: string; label: string }> = (registeredImageWorkflow?.loraProfiles || [])
    .filter((profile: any) => profile.id && profile.id !== 'consistency')
    .map((profile: any) => ({ id: profile.id, label: profile.name || profile.id }));
  const selectedFunctionalLora = (draftAiImageConfig.loraProfiles || [])
    .find(profile => profile !== 'consistency') || '';
  const isTT26ImageConfig = isTT26ImageModel(configuredImageModel);
  const flowModel = configuredImageModel.trim().toLowerCase();
  const isFlow = /^banana-(3|2\.1|2-lite)-flow$/.test(flowModel);
  const flowDefaultSize = isFlow && flowModel !== 'banana-3-flow';
  const isBanana3ImageConfig = isBanana3ImageModel(configuredImageModel);
  const isSeedream55ImageConfig = isSeedream55ImageModel(configuredImageModel);
  const isMinimaxH3ImageConfig = isMinimaxH3ImageModel(configuredImageModel);
  const showExtendedImageControls = isReferencedImageModel || isTT26ImageConfig;
  const tt26Capabilities = getTTImageModelCapabilities(isTT26ImageModel(configuredImageModel) ? configuredImageModel : 'tt-image-2.6');
  const selectedOutputFormat = String(draftAiImageConfig.outputFormat || 'png').toLowerCase();
  const isReferencedOutputFormat = hasFieldReference(draftAiImageConfig.outputFormat);
  const isGifOutput = isTT26ImageConfig && !isReferencedImageModel && !isReferencedOutputFormat && selectedOutputFormat === 'gif';
  const lingwuImageModelProfile = getLingwuImageModelProfile(configuredImageModel);
  const imageResolutionOptions = isQwenImageConfig
    ? ['0.5k', '1k', '1.5k', '2k']
    : (lingwuImageModelProfile.allowedImageSizes || ['1K', '2K', '4K']).map((value: string) => value.toLowerCase());
  const imageAspectRatioOptions = lingwuImageModelProfile.allowedAspectRatios || ['1:1', '16:9', '9:16', '4:3', '3:4'];
  const imageModelControls: Array<{ key: 'mode' | 'quality' | 'complexity'; label: string; fallback: string; options: string[][] }> = isSeedream55ImageConfig
    ? []
    : isBanana3ImageConfig || isFlow
      ? []
    : isMinimaxH3ImageConfig
      ? [{ key: 'mode', label: '模型版本', fallback: 'standard', options: [['standard', 'standard'], ['highspeed', 'highspeed']] }]
      : [
          { key: 'mode', label: '生成模式', fallback: 'standard', options: [['standard', 'auto'], ['enhanced', 'high']] },
          { key: 'quality', label: '画质', fallback: 'auto', options: [['auto', 'auto'], ['high', 'high'], ['max', 'max']] },
          ...(showExtendedImageControls ? [{ key: 'complexity' as const, label: '复杂度', fallback: 'medium', options: [['low', 'low'], ['medium', 'mid'], ['high', 'high']] }] : [])
        ];
  const [draftAiVideoConfig, setDraftAiVideoConfig] = useState(field.aiVideoConfig || { duration: '10', resolution: '1080P', ratio: '16:9', sound: 'false', mode: 'fast' });
  const [draftAiTextConfig, setDraftAiTextConfig] = useState(field.aiTextConfig || {});
  const [availableSkills, setAvailableSkills] = useState<any[]>([]);
  const [showPromptRefs, setShowPromptRefs] = useState(false);

  useEffect(() => {
    if (showMenu) {
      setDraftPrompt(field.prompt || '');
      setDraftRefs(field.refFields || []);
      setDraftAiImageConfig(field.aiImageConfig || { count: 1, size: '1024x1024' });
      setDraftAiVideoConfig(field.aiVideoConfig || { duration: '10', resolution: '1080P', ratio: '16:9', sound: 'false', mode: 'fast' });
      setDraftAiTextConfig(field.aiTextConfig || {});
      setIsTypeExpanded(true);
    }
  }, [showMenu, field.prompt, field.refFields, field.aiImageConfig, field.aiVideoConfig, field.aiTextConfig]);

  useEffect(() => {
    if (!showMenu || field.type !== 'aiImage') return;
    let cancelled = false;
    const api = (window as any).electronAPI;
    if (!api?.listComfyUIWorkflows) {
      setRegisteredComfyUIWorkflows([]);
      return;
    }
    api.listComfyUIWorkflows()
      .then((workflows: any) => {
        if (!cancelled) setRegisteredComfyUIWorkflows(Array.isArray(workflows) ? workflows : []);
      })
      .catch(() => {
        if (!cancelled) setRegisteredComfyUIWorkflows([]);
      });
    return () => { cancelled = true; };
  }, [showMenu, field.type]);

  useEffect(() => {
    if (!showMenu || field.type !== 'aiText') return;
    let cancelled = false;
    const api = (window as any).electronAPI;
    if (!api?.listSkills) {
      setAvailableSkills([]);
      return;
    }
    api.listSkills()
      .then((state: any) => {
        if (!cancelled) setAvailableSkills(Array.isArray(state?.skills) ? state.skills : []);
      })
      .catch(() => {
        if (!cancelled) setAvailableSkills([]);
      });
    return () => { cancelled = true; };
  }, [showMenu, field.type]);

  const [localWidth, setLocalWidth] = useState<number | null>(null);

  const ref = useClickOutside(() => setIsEditing(false));
  const menuRef = useClickOutside(() => setShowMenu(false));
  const actionMenuRef = useClickOutside(() => setShowActionMenu(false));

  const handleResizeStart = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.pageX;
    const startWidth = field.width || 150;
    
    let latestWidth = startWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      requestAnimationFrame(() => {
        const diff = moveEvent.pageX - startX;
        latestWidth = Math.max(60, startWidth + diff);
        setLocalWidth(latestWidth);
      });
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      setLocalWidth(null);
      if (latestWidth !== startWidth) {
         onResize(latestWidth);
      }
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  };

  const currentWidth = localWidth !== null ? localWidth : (field.width || 150);

  return (
    <th 
      draggable={!isEditing}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onContextMenu={onContextMenu}
      className={cn(
        "font-normal border-r border-b border-gray-200 relative group select-none hover:bg-gray-100 transition-colors z-40",
        isSelected ? "bg-blue-100 text-blue-900" : "bg-gray-50 text-gray-700",
        isDragged ? "opacity-50 bg-gray-200" : "",
        isDragOver ? "border-l-2 border-l-blue-500" : "",
        frozenLeftOffset !== undefined ? "sticky z-[41]" : "",
        isFrozenLast && frozenLeftOffset !== undefined ? "shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]" : ""
      )}
      style={{ width: currentWidth, minWidth: currentWidth, maxWidth: currentWidth, left: frozenLeftOffset }}
    >
      {field.color && (
         <div className="absolute top-0 left-0 right-0 h-[3px] z-[5]" style={{ backgroundColor: field.color }} />
      )}
      <div 
        className="flex items-center px-2 h-8 cursor-pointer"
        onClick={(e) => onSelectCol(e)}
        onDoubleClick={() => setIsEditing(true)}
      >
        <div className="flex items-center justify-center cursor-pointer hover:bg-gray-200 p-0.5 rounded mr-1" onClick={(e) => { e.stopPropagation(); setShowMenu(true); }}>
           <FieldIcon type={field.type} className="w-[14px] h-[14px] text-gray-500" />
        </div>
        
        {isEditing ? (
          <div ref={ref} className="flex-1 flex" onClick={e => e.stopPropagation()}>
            <input 
              autoFocus
              className="flex-1 w-full bg-white px-1 outline-none ring-1 ring-blue-500 rounded-sm"
              defaultValue={field.name}
              onBlur={(e) => {
                const val = e.target.value.trim();
                if (val) onRename(val);
                setIsEditing(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </div>
        ) : (
          <>
            <span className="truncate flex-1 flex items-center" title={field.name}>
                {field.name}
                {isIndividuallyFrozen && <Lock className="w-3 h-3 ml-1 text-gray-400 shrink-0" />}
            </span>
            <div className="cursor-pointer p-0.5 rounded hover:bg-gray-200 flex items-center justify-center shrink-0" onClick={(e) => { e.stopPropagation(); setShowActionMenu(true); }}>
              {filterRules && filterRules.length > 0 ? (
                <div className="text-blue-500 flex items-center"><Filter className="w-3.5 h-3.5" /></div>
              ) : sortDirection ? (
                <div className="text-blue-500 flex items-center"><ArrowDownUp className="w-3.5 h-3.5" /></div>
              ) : (
                <ChevronDown className="w-4 h-4 opacity-0 group-hover:opacity-100 text-gray-400" />
              )}
            </div>
          </>
        )}
      </div>

      {showActionMenu && (
        <div ref={actionMenuRef} className={cn("absolute top-full mt-1 w-72 bg-white rounded-lg shadow-lg border border-gray-200 z-50 py-1 flex flex-col max-h-[400px]", colIdx < totalCols / 2 ? "left-0" : "right-0")} onClick={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}>
           <div className="px-3 py-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wider shrink-0 flex items-center justify-between">
              <span>{lang === 'en' ? 'Filter' : '筛选'}</span>
              {(filterRules && filterRules.length > 0) && (
                  <button 
                      className="text-xs text-blue-600 hover:text-blue-800 font-normal normal-case" 
                      onClick={() => {
                          onFilterField('clear_all', '');
                          setShowActionMenu(false);
                      }}
                  >
                      {lang === 'en' ? 'Clear' : '清除筛选'}
                  </button>
              )}
           </div>
           <div className="px-3 pb-2 shrink-0 relative">
             <input type="text" className="w-full border border-gray-300 rounded px-2 py-1 text-sm outline-none focus:border-blue-500 pr-7" placeholder={lang === 'en' ? "Search in column..." : "在列中搜索..."} value={colFilterSearch} onChange={(e) => {
                 const val = e.target.value;
                 setColFilterSearch(val);
                 if (val) {
                     const lowerVal = val.toLowerCase();
                     const newSelected = new Set<string>(distinctValues.filter(v => v.toLowerCase().includes(lowerVal)));
                     handleUpdateFilter(newSelected);
                 } else {
                     const newSelected = new Set<string>(distinctValues);
                     if (emptyCount > 0) newSelected.add('__EMPTY__');
                     handleUpdateFilter(newSelected);
                 }
             }} onKeyDown={(e) => {
                 if (e.key === 'Enter') {
                     setShowActionMenu(false);
                 }
             }} />
             {colFilterSearch && (
                 <button className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600" onClick={() => {
                     setColFilterSearch('');
                     const newSelected = new Set<string>(distinctValues);
                     if (emptyCount > 0) newSelected.add('__EMPTY__');
                     setDraftSelectedValues(newSelected);
                     handleUpdateFilter(newSelected);
                 }}>
                     <X className="w-3.5 h-3.5" />
                 </button>
             )}
           </div>
           
           <div className="px-3 py-1 flex-1 overflow-y-auto">
              <label className="flex items-center space-x-2 py-1 hover:bg-gray-50 px-1 rounded cursor-pointer min-h-[28px]">
                 <input 
                     type="checkbox" 
                     className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 shrink-0"
                     checked={draftSelectedValues.size === distinctValues.length + (emptyCount > 0 ? 1 : 0) && draftSelectedValues.size > 0} 
                     ref={el => {
                         if (el) {
                             const isAll = draftSelectedValues.size === distinctValues.length + (emptyCount > 0 ? 1 : 0);
                             const isNone = draftSelectedValues.size === 0;
                             el.indeterminate = !isAll && !isNone;
                         }
                     }}
                     onChange={(e) => {
                         if (e.target.checked) {
                             const newSelected = new Set<string>(distinctValues);
                             if (emptyCount > 0) newSelected.add('__EMPTY__');
                             handleUpdateFilter(newSelected);
                         } else {
                             handleUpdateFilter(new Set<string>());
                         }
                         setColFilterSearch('');
                     }}
                 />
                 <span className="text-sm text-gray-700 truncate flex-1">{lang === 'en' ? 'Select All' : '全选'}</span>
                 <span className="text-sm text-gray-400 shrink-0">({distinctValues.length + (emptyCount > 0 ? 1 : 0)})</span>
              </label>
              
              <label className="flex items-center space-x-2 py-1 hover:bg-gray-50 px-1 rounded cursor-pointer min-h-[28px]">
                 <input 
                     type="checkbox" 
                     className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 shrink-0"
                     checked={draftSelectedValues.has('__EMPTY__')} 
                     onChange={(e) => {
                         const newSelected = new Set<string>(draftSelectedValues);
                         if (e.target.checked) newSelected.add('__EMPTY__'); else newSelected.delete('__EMPTY__');
                         handleUpdateFilter(newSelected);
                     }} 
                 />
                 <span className="text-sm text-gray-700 truncate flex-1">{lang === 'en' ? 'Blank' : '空白'}</span>
                 <span className="text-sm text-gray-400 shrink-0">({emptyCount})</span>
              </label>

              {distinctValues.filter(v => v.toLowerCase().includes(colFilterSearch.toLowerCase())).map(v => (
                  <label key={v} className="flex items-center space-x-2 py-1 hover:bg-gray-50 px-1 rounded cursor-pointer min-h-[28px]">
                     <input 
                         type="checkbox" 
                         className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 shrink-0"
                         checked={draftSelectedValues.has(v)} 
                         onChange={(e) => {
                             const newSelected = new Set<string>(draftSelectedValues);
                             if (e.target.checked) newSelected.add(v); else newSelected.delete(v);
                             handleUpdateFilter(newSelected);
                         }} 
                     />
                     <span className="text-sm text-gray-700 truncate flex-1">{v}</span>
                     <span className="text-sm text-gray-400 shrink-0 ml-1">({valueCounts.get(v)})</span>
                  </label>
              ))}
              {distinctValues.length === 0 && emptyCount === 0 && <div className="text-sm text-gray-400 py-2 px-1">{lang === 'en' ? 'No values' : '无数据'}</div>}
           </div>

           <div className="px-3 py-2 shrink-0 border-t border-gray-50 flex justify-between items-center gap-2">
              <button 
                  className="text-xs text-blue-600 hover:text-blue-800"
                  onClick={() => {
                     const newSelected = new Set<string>();
                     if (!draftSelectedValues.has('__EMPTY__') && emptyCount > 0) newSelected.add('__EMPTY__');
                     distinctValues.forEach(v => {
                         if (!draftSelectedValues.has(v)) newSelected.add(v);
                     });
                     handleUpdateFilter(newSelected);
                  }}
              >
                 {lang === 'en' ? 'Invert' : '反选'}
              </button>
              <div className="flex items-center gap-2">
                  <button className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700" onClick={() => {
                      setShowActionMenu(false);
                  }}>
                      {lang === 'en' ? 'Done' : '完成'}
                  </button>
              </div>
           </div>
           
           <div className="px-3 py-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wider border-t border-gray-100 mt-1 shrink-0">{lang === 'en' ? 'Sort' : '排序'}</div>
           <div className="shrink-0">
             <button className={cn("w-full flex items-center px-3 py-1.5 text-sm transition-colors", sortDirection === 'asc' ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-gray-100')} onClick={() => { onSortField('asc'); setShowActionMenu(false); }}>
                <ArrowDownUp className="w-4 h-4 mr-2 opacity-70" /> {lang === 'en' ? 'Sort A-Z' : '正序 (A-Z)'}
             </button>
             <button className={cn("w-full flex items-center px-3 py-1.5 text-sm transition-colors", sortDirection === 'desc' ? 'bg-blue-50 text-blue-700' : 'text-gray-700 hover:bg-gray-100')} onClick={() => { onSortField('desc'); setShowActionMenu(false); }}>
                <ArrowDownUp className="w-4 h-4 mr-2 opacity-70" /> {lang === 'en' ? 'Sort Z-A' : '倒序 (Z-A)'}
             </button>
             {sortDirection && (
                <button className="w-full flex items-center px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 transition-colors" onClick={() => { onSortField(null); setShowActionMenu(false); }}>
                  <X className="w-4 h-4 mr-2 opacity-70" /> {lang === 'en' ? 'Clear Sort' : '恢复默认排序'}
                </button>
             )}
           </div>
        </div>
      )}

      {showMenu && (
        <div ref={menuRef} className="absolute top-full left-0 mt-1 w-64 bg-white rounded-lg shadow-lg border border-gray-200 z-50 p-2" onClick={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}>
           <div className="flex items-center justify-between mb-2">
             <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{lang === 'en' ? 'Change Type' : '修改类型'}</div>
             <button onClick={() => setIsTypeExpanded(!isTypeExpanded)} className="text-gray-400 hover:text-gray-600 transition-colors">
               <ChevronDown className={cn("w-4 h-4 transition-transform", isTypeExpanded ? "" : "-rotate-90")} />
             </button>
           </div>
           {isTypeExpanded ? (
             <div className="grid grid-cols-2 gap-1 mb-3">
               {FIELD_TYPES.map(ft => (
                 <div 
                   key={ft.type} 
                   className={cn("flex items-center px-2 py-1.5 rounded cursor-pointer text-sm transition-colors", field.type === ft.type ? 'bg-blue-50 text-blue-700' : 'hover:bg-gray-100')}
                   onClick={() => { onChangeType(ft.type); setIsTypeExpanded(false); }}
                 >
                   <FieldIcon type={ft.type} className={cn("w-4 h-4 mr-2", field.type === ft.type ? "text-blue-700" : "")} />
                   <span className="flex-1 truncate">{lang === 'en' ? ft.label : ft.labelZh}</span>
                 </div>
               ))}
             </div>
           ) : (() => {
             const currentType = FIELD_TYPES.find(t => t.type === field.type);
             if (!currentType) return null;
             return (
               <div className="mb-3">
                 <div 
                   className="flex items-center px-2 py-1.5 rounded cursor-pointer text-sm transition-colors bg-blue-50 text-blue-700 border border-blue-100"
                   onClick={() => setIsTypeExpanded(true)}
                 >
                   <FieldIcon type={currentType.type} className="w-4 h-4 mr-2" />
                   <span className="flex-1 truncate">{lang === 'en' ? currentType.label : currentType.labelZh}</span>
                 </div>
               </div>
             );
           })()}

           {field.type === 'formula' && (
             <div className="border-t border-gray-100 pt-3">
                <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">{lang === 'en' ? 'Formula Setup' : '公式设置'}</div>
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1 relative">
                      <label className="block text-xs text-gray-600">{lang === 'en' ? 'Expression' : '表达式 (如 {价格} * {数量})'}</label>
                      <button
                        onClick={() => setShowPromptRefs(!showPromptRefs)}
                        className="text-[10px] bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded border border-blue-100 hover:bg-blue-100 flex items-center"
                      >
                        <Plus className="w-3 h-3 mr-0.5" />
                        {lang === 'en' ? 'Insert Field' : '引用字段'}
                      </button>
                      {showPromptRefs && (
                        <div className="absolute top-full right-0 mt-1 w-48 bg-white border border-gray-200 rounded-lg shadow-lg z-50 p-2 max-h-48 overflow-y-auto">
                          <div className="text-[10px] text-gray-500 mb-1 px-1">{lang === 'en' ? 'Select field to insert' : '选择要插入的字段'}</div>
                          <div className="flex flex-col space-y-1">
                            {allFields.filter(f => f.id !== field.id).map(f => (
                              <button
                                key={f.id}
                                onClick={() => {
                                  const el = document.getElementById(`prompt-textarea-${field.id}`) as HTMLTextAreaElement;
                                  const cursorPosition = el ? el.selectionStart : draftPrompt.length;
                                  const textBefore = draftPrompt.substring(0, cursorPosition);
                                  const textAfter = draftPrompt.substring(cursorPosition);
                                  const newPrompt = textBefore + `{${f.name}}` + textAfter;
                                  const newRefs = Array.from(new Set([...draftRefs, f.id]));
                                  setDraftPrompt(newPrompt);
                                  setDraftRefs(newRefs);
                                  setShowPromptRefs(false);
                                  setTimeout(() => {
                                     if (el) { el.focus(); el.setSelectionRange(cursorPosition + f.name.length + 2, cursorPosition + f.name.length + 2); }
                                  }, 0);
                                }}
                                className="text-xs text-left px-2 py-1.5 hover:bg-gray-100 rounded text-gray-700"
                              >
                                {f.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <textarea
                      id={`prompt-textarea-${field.id}`}
                      className="w-full text-sm border border-gray-300 rounded p-1.5 h-16 outline-none focus:border-blue-500 font-mono"
                      placeholder="e.g. {Price} * {Qty} + 10"
                      value={draftPrompt}
                      onChange={(e) => setDraftPrompt(e.target.value)}
                      onMouseDown={e => e.stopPropagation()}
                    />
                    <div className="mt-3 flex justify-end items-center">
                      <button 
                        className="text-xs bg-blue-600 text-white px-3 flex items-center h-7 rounded hover:bg-blue-700 transition-colors shadow-sm"
                        onClick={() => {
                          onUpdateField({ prompt: draftPrompt, refFields: draftRefs });
                          setShowMenu(false);
                        }}
                      >
                        {lang === 'en' ? 'Save' : '保存公式'}
                      </button>
                    </div>
                  </div>
                </div>
             </div>
           )}

           {(field.type === 'aiText' || field.type === 'aiImage' || field.type === 'aiVideo') && (
             <div className="border-t border-gray-100 pt-3">
               <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">{lang === 'en' ? (field.type === 'aiVideo' ? 'AI Video Setup' : field.type === 'aiText' ? 'Smart Text Setup' : 'AI Image Setup') : (field.type === 'aiVideo' ? '智能视频设置' : field.type === 'aiText' ? '智能文本设置' : '智能图片设置')}</div>
               <div className="space-y-3">
                 <div>
                                       <div className="flex items-center justify-between mb-1 relative">
                      <label className="block text-xs text-gray-600">{lang === 'en' ? 'Prompt' : '提示词'}</label>
                      <button
                        onClick={() => setShowPromptRefs(!showPromptRefs)}
                        className="text-[10px] bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded border border-blue-100 hover:bg-blue-100 flex items-center"
                      >
                        <Plus className="w-3 h-3 mr-0.5" />
                        {lang === 'en' ? 'Insert Field' : '引用字段'}
                      </button>
                      {showPromptRefs && (
                        <div className="absolute top-full right-0 mt-1 w-48 bg-white border border-gray-200 rounded-lg shadow-lg z-50 p-2 max-h-48 overflow-y-auto">
                          <div className="text-[10px] text-gray-500 mb-1 px-1">{lang === 'en' ? 'Select field to insert' : '选择要插入的字段'}</div>
                          <div className="flex flex-col space-y-1">
                            {allFields.filter(f => f.id !== field.id).map(f => (
                              <button
                                key={f.id}
                                onClick={() => {
                                  const el = document.getElementById(`prompt-textarea-${field.id}`) as HTMLTextAreaElement;
                                  const cursorPosition = el ? el.selectionStart : draftPrompt.length;
                                  const textBefore = draftPrompt.substring(0, cursorPosition);
                                  const textAfter = draftPrompt.substring(cursorPosition);
                                  const newPrompt = textBefore + `{${f.name}}` + textAfter;
                                  const newRefs = Array.from(new Set([...draftRefs, f.id]));
                                  setDraftPrompt(newPrompt);
                                  setDraftRefs(newRefs);
                                  setShowPromptRefs(false);
                                  setTimeout(() => {
                                     if (el) { el.focus(); el.setSelectionRange(cursorPosition + f.name.length + 2, cursorPosition + f.name.length + 2); }
                                  }, 0);
                                }}
                                className="text-xs text-left px-2 py-1.5 hover:bg-gray-100 rounded text-gray-700"
                              >
                                {f.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <textarea
                      id={`prompt-textarea-${field.id}`}
                      className="w-full text-sm border border-gray-300 rounded p-1.5 h-16 outline-none focus:border-blue-500"
                      placeholder={lang === 'en' ? "e.g. Translate to Spanish" : "例如：翻译为西班牙语"}
                      value={draftPrompt}
                      onChange={(e) => setDraftPrompt(e.target.value)}
                      onMouseDown={e => e.stopPropagation()}
                    />
                    {field.type === 'aiImage' && (
                     <div className="mt-2 space-y-2">
                       <div>
                         <label className="block text-[10px] text-gray-500 mb-1">原始图片</label>
                         <div className="relative">
                           <textarea
                             className="w-full text-xs border border-gray-300 rounded p-1 outline-none"
                             value={draftAiImageConfig.sourceImageTemplate || ''}
                             placeholder="{Image 1} {Image 2}"
                             onChange={e => setDraftAiImageConfig(prev => ({ ...prev, sourceImageTemplate: e.target.value }))}
                             onMouseDown={e => e.stopPropagation()}
                           />
                           <select 
                             className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                             value=""
                             onChange={e => {
                               if (!e.target.value) return;
                               const curTpl = draftAiImageConfig.sourceImageTemplate || '';
                               setDraftAiImageConfig(prev => ({ ...prev, sourceImageTemplate: curTpl + `{${e.target.value}}` }));
                             }}
                           >
                             <option value="">+ 引用</option>
                             {allFields.filter(f => f.id !== field.id && (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo' || f.type === 'url')).map(f => (
                               <option key={f.id} value={f.name}>{f.name}</option>
                             ))}
                           </select>
                         </div>
                       </div>
                       <div className="flex flex-col gap-1 mt-1">
                         <label className="flex items-center gap-1 cursor-pointer w-max">
                           <input type="checkbox" checked={!!draftAiImageConfig.isRetouchMode} onChange={e => setDraftAiImageConfig(prev => ({ ...prev, isRetouchMode: e.target.checked }))} onMouseDown={e=>e.stopPropagation()} />
                           <span className="text-[10px] text-gray-600">开启局部修图模式 (引用裁切数据)</span>
                         </label>
                         {draftAiImageConfig.isRetouchMode && (
                           <div className="pl-4 flex flex-col gap-1 mb-1">
                             <label className="flex items-center gap-1 cursor-pointer w-max">
                               <input type="checkbox" checked={!!draftAiImageConfig.saveToSourceFolder} onChange={e => setDraftAiImageConfig(prev => ({ ...prev, saveToSourceFolder: e.target.checked }))} onMouseDown={e=>e.stopPropagation()} />
                               <span className="text-[10px] text-gray-600">保存到原图同级目录并加 -gan 后缀</span>
                             </label>
                             <label className="flex items-center gap-1 cursor-pointer w-max">
                               <input type="checkbox" checked={draftAiImageConfig.scaleToSource !== false} onChange={e => setDraftAiImageConfig(prev => ({ ...prev, scaleToSource: e.target.checked }))} onMouseDown={e=>e.stopPropagation()} />
                               <span className="text-[10px] text-gray-600">保持实际被裁切区域像素尺寸保存</span>
                             </label>
                           </div>
                         )}
                       </div>
                       <div className="grid grid-cols-3 gap-2">
                         {flowDefaultSize ? <div className="text-[10px] text-gray-500">分辨率<div className="text-xs py-1.5">网页默认</div></div> :
                         <div className={cn('flex flex-col', isGifOutput && 'opacity-45')} title={isGifOutput ? 'GIF 尺寸由模型决定' : undefined}>
                           <label className="block text-[10px] text-gray-500 mb-1">分辨率</label>
                           <div className="flex items-stretch border border-gray-300 bg-white rounded">
                             <div className="relative flex-1 w-0">
                               <select 
                                  disabled={isGifOutput}
                                  className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                  value={draftAiImageConfig.resolution || '1k'}
                                  onChange={e => setDraftAiImageConfig(prev => ({ ...prev, resolution: e.target.value }))}
                               >
                                  {!imageResolutionOptions.includes((draftAiImageConfig.resolution || '1k').toLowerCase()) && (
                                     <option value={draftAiImageConfig.resolution}>{draftAiImageConfig.resolution}</option>
                                  )}
                                  {imageResolutionOptions.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}
                               </select>
                               <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                                 <ChevronDown className="w-3 h-3 text-gray-500" />
                               </div>
                             </div>
                             <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                               <Plus className="w-3 h-3 text-gray-500" />
                               <select 
                                  disabled={isGifOutput}
                                  className="absolute inset-0 opacity-0 cursor-pointer text-[10px]"
                                  title="引用字段"
                                  value=""
                                  onChange={e => {
                                    if (!e.target.value) return;
                                    setDraftAiImageConfig(prev => ({ ...prev, resolution: `{${e.target.value}}` }));
                                  }}
                               >
                                  <option value="">+ 引用</option>
                                  {allFields.filter(f => f.id !== field.id).map(f => (
                                    <option key={f.id} value={f.name}>{f.name}</option>
                                  ))}
                               </select>
                             </div>
                           </div>
                         </div>}
                         <div className={cn('flex flex-col', isGifOutput && 'opacity-45')} title={isGifOutput ? 'GIF 比例由模型决定' : undefined}>
                           <label className="block text-[10px] text-gray-500 mb-1">比例</label>
                           <div className="flex items-stretch border border-gray-300 bg-white rounded">
                             <div className="relative flex-1 w-0">
                               <select 
                                  disabled={isGifOutput}
                                  className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                  value={draftAiImageConfig.ratio || (isQwenImageConfig ? '' : '1:1')}
                                  onChange={e => setDraftAiImageConfig(prev => ({ ...prev, ratio: e.target.value }))}
                               >
                                  {isQwenImageConfig && <option value="">自动（图生图跟随首图）</option>}
                                  {!imageAspectRatioOptions.includes(draftAiImageConfig.ratio || (isQwenImageConfig ? '' : '1:1')) && (
                                     <option value={draftAiImageConfig.ratio}>{draftAiImageConfig.ratio}</option>
                                  )}
                                  {imageAspectRatioOptions.map((value: string) => <option key={value} value={value}>{value === 'auto' ? '自动' : value}</option>)}
                               </select>
                               <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                                 <ChevronDown className="w-3 h-3 text-gray-500" />
                               </div>
                             </div>
                             <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                               <Plus className="w-3 h-3 text-gray-500" />
                               <select 
                                  disabled={isGifOutput}
                                  className="absolute inset-0 opacity-0 cursor-pointer text-[10px]"
                                  title="引用字段"
                                  value=""
                                  onChange={e => {
                                    if (!e.target.value) return;
                                    setDraftAiImageConfig(prev => ({ ...prev, ratio: `{${e.target.value}}` }));
                                  }}
                               >
                                  <option value="">+ 引用</option>
                                  {allFields.filter(f => f.id !== field.id).map(f => (
                                    <option key={f.id} value={f.name}>{f.name}</option>
                                  ))}
                               </select>
                             </div>
                           </div>
                         </div>
                         <div>
                           <label className="block text-[10px] text-gray-500 mb-1">生成数量</label>
                           <input 
                             type="number"
                             min="1"
                             max="10"
                             className="w-full text-xs border border-gray-300 rounded p-1 outline-none"
                             value={draftAiImageConfig.count || 1}
                             onChange={e => setDraftAiImageConfig(prev => ({ ...prev, count: parseInt(e.target.value) || 1 }))}
                             onMouseDown={e => e.stopPropagation()}
                           />
                         </div>
                       </div>
                       {imageModelControls.length > 0 && <div className={cn('grid gap-2', imageModelControls.length >= 3 ? 'grid-cols-3' : imageModelControls.length === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
                         {imageModelControls.map(control => (
                           <div key={control.key}>
                             <label className="block text-[10px] text-gray-500 mb-1">{control.label}</label>
                             <div className="flex items-stretch border border-gray-300 bg-white rounded">
                               <div className="relative flex-1 w-0">
                               <select aria-label={control.label} className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                 value={control.key === 'mode' && ['auto', 'high', '标准', '增强'].includes(draftAiImageConfig.mode || '') ? normalizeImageControls({ mode: draftAiImageConfig.mode }).mode : draftAiImageConfig[control.key] || control.fallback}
                                 onChange={e => setDraftAiImageConfig(prev => ({ ...prev, [control.key]: e.target.value }))}>
                                 {!(control.key === 'mode' && ['auto', 'high', '标准', '增强'].includes(draftAiImageConfig.mode || '')) && !control.options.some(option => option[0] === (draftAiImageConfig[control.key] || control.fallback)) &&
                                   <option value={draftAiImageConfig[control.key]}>{draftAiImageConfig[control.key]}</option>}
                                 {control.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                               </select>
                               <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none"><ChevronDown className="w-3 h-3 text-gray-500" /></div>
                               </div>
                               <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                               <Plus className="w-3 h-3 text-gray-500" />
                               <select aria-label={`${control.label}引用字段`} title="引用字段" className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value=""
                                 onChange={e => { if (e.target.value) setDraftAiImageConfig(prev => ({ ...prev, [control.key]: `{${e.target.value}}` })); }}>
                                 <option value="">+ 引用</option>
                                 {allFields.filter(f => f.id !== field.id).map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                               </select>
                               </div>
                             </div>
                           </div>
                         ))}
                       </div>}
                       {(isBanana3ImageConfig || (isFlow && flowModel !== 'banana-2-lite-flow')) && (
                         <div className="grid grid-cols-3 gap-2">
                           {([
                             { key: 'thinkingLevel', label: '生成模式', fallback: 'minimal', options: [['minimal', 'auto'], ['medium', 'mid'], ['high', 'high']] },
                             { key: 'background', label: '背景', fallback: 'AUTO', options: [['AUTO', '自动'], ['OPAQUE', '不透明'], ['TRANSPARENT', '透明']] },
                             { key: 'webSearch', label: '联网搜索', fallback: 'false', options: [['false', '关闭'], ['true', '开启']] }
                           ] as const).filter(control => !isFlow || control.key === 'thinkingLevel').map(control => (
                             <div key={control.key}>
                               <label className="block text-[10px] text-gray-500 mb-1">{isFlow ? '思考等级' : control.label}</label>
                               <div className="flex items-stretch border border-gray-300 bg-white rounded">
                                 <div className="relative min-w-0 flex-1">
                                   <select aria-label={control.label} className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                     value={draftAiImageConfig[control.key] || control.fallback}
                                     onChange={e => setDraftAiImageConfig(prev => ({ ...prev, [control.key]: e.target.value }))}>
                                     {!control.options.some(option => option[0] === (draftAiImageConfig[control.key] || control.fallback)) && <option value={draftAiImageConfig[control.key]}>{draftAiImageConfig[control.key]}</option>}
                                     {control.options.map(([value, label]) => <option key={value} value={value}>{isFlow ? (value==='minimal'?'低':value==='medium'?'中':'高') : label}</option>)}
                                   </select>
                                   <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none"><ChevronDown className="w-3 h-3 text-gray-500" /></div>
                                 </div>
                                 <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                                   <Plus className="w-3 h-3 text-gray-500" />
                                   <select aria-label={`${control.label}引用字段`} title="引用字段" className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value=""
                                     onChange={e => { if (e.target.value) setDraftAiImageConfig(prev => ({ ...prev, [control.key]: `{${e.target.value}}` })); }}>
                                     <option value="">+ 引用</option>
                                     {allFields.filter(f => f.id !== field.id).map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                   </select>
                                 </div>
                               </div>
                             </div>
                           ))}
                         </div>
                       )}
                       {showExtendedImageControls && (
                         <div className="rounded border border-gray-200 bg-gray-50/60 px-2 py-1.5 space-y-2">
                           <div className="flex items-center justify-between gap-3">
                             <span className="max-w-28 truncate text-[10px] text-gray-500 whitespace-nowrap" title={draftAiImageConfig.outputFormat || 'png'}>格式：{isReferencedOutputFormat ? draftAiImageConfig.outputFormat : selectedOutputFormat.toUpperCase()}</span>
                             <div className="flex items-center gap-2">
                               <label className={cn('flex items-center gap-1 text-[10px]', tt26Capabilities?.outputFormats.includes('svg') ? 'text-gray-600 cursor-pointer' : 'text-gray-300 cursor-not-allowed')} title={tt26Capabilities?.outputFormats.includes('svg') ? '输出 SVG 矢量文件' : '当前官转渠道不支持 SVG'}>
                                 <input type="checkbox" disabled={!tt26Capabilities?.outputFormats.includes('svg')} checked={selectedOutputFormat === 'svg'} onChange={e => setDraftAiImageConfig(prev => ({ ...prev, outputFormat: e.target.checked ? 'svg' : 'png' }))} />
                                 SVG
                               </label>
                               <label className="flex items-center gap-1 text-[10px] text-gray-600 cursor-pointer">
                                 <input type="checkbox" checked={selectedOutputFormat === 'gif'} onChange={e => setDraftAiImageConfig(prev => ({ ...prev, outputFormat: e.target.checked ? 'gif' : 'png' }))} />
                                 GIF
                               </label>
                               <div className="relative h-5 w-6 flex items-center justify-center rounded border border-gray-200 bg-white hover:bg-gray-50">
                                 <Plus className="w-3 h-3 text-gray-500" />
                                 <select aria-label="输出格式引用字段" title="引用字段" className="absolute inset-0 opacity-0 cursor-pointer" value="" onChange={e => { if (e.target.value) setDraftAiImageConfig(prev => ({ ...prev, outputFormat: `{${e.target.value}}` })); }}>
                                   <option value="">+ 引用</option>
                                   {allFields.filter(f => f.id !== field.id).map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                 </select>
                               </div>
                             </div>
                           </div>
                           {isGifOutput && (
                             <div className="grid grid-cols-2 gap-2">
                               {([
                                 { key: 'frameCount', label: 'GIF 帧数', fallback: '9', options: ['4', '6', '9', '12', '16'] },
                                 { key: 'frameDurationMs', label: '单帧时长', fallback: '200', options: ['100', '200', '300', '500', '1000'] }
                               ] as const).map(control => (
                                 <div key={control.key}>
                                   <label className="block text-[10px] text-gray-500 mb-1">{control.label}{control.key === 'frameDurationMs' ? '（ms）' : ''}</label>
                                   <div className="flex items-stretch rounded border border-gray-300 bg-white">
                                     <select className="min-w-0 flex-1 bg-transparent p-1 text-xs outline-none" value={draftAiImageConfig[control.key] || control.fallback} onChange={e => setDraftAiImageConfig(prev => ({ ...prev, [control.key]: e.target.value }))}>
                                       {!control.options.some(value => value === (draftAiImageConfig[control.key] || control.fallback)) && <option value={draftAiImageConfig[control.key]}>{draftAiImageConfig[control.key]}</option>}
                                       {control.options.map(value => <option key={value} value={value}>{value}</option>)}
                                     </select>
                                     <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50">
                                       <Plus className="w-3 h-3 text-gray-500" />
                                       <select aria-label={`${control.label}引用字段`} title="引用字段" className="absolute inset-0 opacity-0 cursor-pointer" value="" onChange={e => { if (e.target.value) setDraftAiImageConfig(prev => ({ ...prev, [control.key]: `{${e.target.value}}` })); }}>
                                         <option value="">+ 引用</option>
                                         {allFields.filter(f => f.id !== field.id).map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                       </select>
                                     </div>
                                   </div>
                                 </div>
                               ))}
                             </div>
                           )}
                         </div>
                       )}
                       {isQwenImageConfig && <p className="text-[10px] text-gray-500">
                         {isQwenFaceConfig
                           ? 'Qwen Face：0.5–2K，固定 2 张参考图；图 1 为基图，图 2 为身份参考，默认跟随首图比例。'
                           : 'Qwen：0.5–2K，最多 5 张参考图；图生图默认跟随首图比例，画质 auto/high/max 对应 25/30/40 步。'}
                       </p>}
                       {supportsQwenLoraProfiles && (
                         <div className="flex items-center justify-between gap-2">
                           <label className="flex items-center gap-1 cursor-pointer w-max">
                             <input
                               type="checkbox"
                               checked={isConsistencyEnabled}
                               onChange={e => setDraftAiImageConfig(prev => {
                                 const profiles = new Set(prev.loraProfiles || []);
                                 if (e.target.checked) profiles.add('consistency'); else profiles.delete('consistency');
                                 return {
                                   ...prev,
                                   modelTemplate: /^qwen-image-2\.1-consistency-local$/i.test(prev.modelTemplate || '')
                                     ? 'qwen-image-2.1-local'
                                     : prev.modelTemplate,
                                   loraProfiles: [...profiles]
                                 };
                               })}
                               onMouseDown={e => e.stopPropagation()}
                             />
                             <span className="text-[10px] text-gray-600">保真增强</span>
                           </label>
                           <div className="flex items-stretch w-40 border border-gray-300 rounded bg-white overflow-hidden">
                             <div className="relative flex-1 min-w-0">
                               <select
                                 aria-label="功能 LoRA"
                                 title="选择已注册的功能 LoRA"
                                 disabled={qwenFunctionalLoraOptions.length === 0 && !selectedFunctionalLora}
                                 value={selectedFunctionalLora}
                                 onChange={e => setDraftAiImageConfig(prev => ({
                                   ...prev,
                                   loraProfiles: [
                                     ...(prev.loraProfiles || []).filter(profile => profile === 'consistency'),
                                     ...(e.target.value ? [e.target.value] : [])
                                   ]
                                 }))}
                                 className="w-full h-full text-[10px] text-gray-600 py-1 pl-2 pr-5 bg-transparent outline-none appearance-none disabled:bg-gray-50 disabled:text-gray-400"
                               >
                                 <option value="">{qwenFunctionalLoraOptions.length === 0 ? '功能 LoRA（暂无）' : '选择功能 LoRA'}</option>
                                 {selectedFunctionalLora && !qwenFunctionalLoraOptions.some(option => option.id === selectedFunctionalLora) && (
                                   <option value={selectedFunctionalLora}>{selectedFunctionalLora}</option>
                                 )}
                                 {qwenFunctionalLoraOptions.map(option => (
                                   <option key={option.id} value={option.id}>{option.label}</option>
                                 ))}
                               </select>
                               <ChevronDown className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-400 pointer-events-none" />
                             </div>
                             <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                               <Plus className="w-3 h-3 text-gray-500" />
                               <select
                                 aria-label="功能 LoRA 引用字段"
                                 title="引用字段"
                                 className="absolute inset-0 opacity-0 cursor-pointer text-[10px]"
                                 value=""
                                 onChange={e => {
                                   if (!e.target.value) return;
                                   setDraftAiImageConfig(prev => ({
                                     ...prev,
                                     loraProfiles: [
                                       ...(prev.loraProfiles || []).filter(profile => profile === 'consistency'),
                                       `{${e.target.value}}`
                                     ]
                                   }));
                                 }}
                               >
                                 <option value="">+ 引用</option>
                                 {allFields.filter(refField => refField.id !== field.id).map(refField => (
                                   <option key={refField.id} value={refField.name}>{refField.name}</option>
                                 ))}
                               </select>
                             </div>
                           </div>
                         </div>
                       )}
                       <div className="relative">
                          <label className="block text-[10px] text-gray-500 mb-1">保存的图片文件名</label>
                          <input 
                            type="text" 
                            className="w-full text-xs border border-gray-300 rounded p-1 outline-none placeholder:text-gray-300"
                            placeholder="例如: {Task Name}_{Date}"
                            value={draftAiImageConfig.filenameTemplate || ''}
                            onChange={e => setDraftAiImageConfig(prev => ({ ...prev, filenameTemplate: e.target.value }))}
                            onMouseDown={e => e.stopPropagation()}
                          />
                          <select 
                             className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                             value=""
                             onChange={e => {
                               if (!e.target.value) return;
                               const curTpl = draftAiImageConfig.filenameTemplate || '';
                               setDraftAiImageConfig(prev => ({ ...prev, filenameTemplate: curTpl + `{${e.target.value}}` }));
                             }}
                           >
                             <option value="">+ 引用</option>
                             {allFields.filter(f => f.id !== field.id).map(f => (
                               <option key={f.id} value={f.name}>{f.name}</option>
                             ))}
                          </select>
                       </div>
                       <div className="relative">
                          <label className="block text-[10px] text-gray-500 mb-1">图片生成模型 (可引用字段，覆盖默认)</label>
                          <input 
                            type="text" 
                            autoComplete="off"
                            list={`model-suggestions-${field.id}`}
                            className="w-full text-xs border border-gray-300 rounded p-1 outline-none placeholder:text-gray-300"
                            placeholder="例如: {Model} 或 dall-e-3"
                            value={draftAiImageConfig.modelTemplate || ''}
                            onChange={e => setDraftAiImageConfig(prev => ({ ...prev, modelTemplate: e.target.value }))}
                            onMouseDown={e => e.stopPropagation()}
                          />
                          <datalist id={`model-suggestions-${field.id}`}>
                            {getAllConfiguredModels(modelSettings?.image).map((m: string) => (
                               <option key={m} value={m} />
                            ))}
                          </datalist>
                          <select 
                             className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                             value=""
                             onChange={e => {
                               if (!e.target.value) return;
                               const curTpl = draftAiImageConfig.modelTemplate || '';
                               setDraftAiImageConfig(prev => ({ ...prev, modelTemplate: curTpl + `{${e.target.value}}` }));
                             }}
                           >
                             <option value="">+ 引用</option>
                             {allFields.filter(f => f.id !== field.id).map(f => (
                               <option key={f.id} value={f.name}>{f.name}</option>
                             ))}
                          </select>
                       </div>
                       <div>
                          <label className="block text-[10px] text-gray-500 mb-1">默认保存目录 (Electron可用)</label>
                          <input 
                            type="text" 
                            className="w-full text-xs border border-gray-300 rounded p-1 outline-none placeholder:text-gray-300"
                            placeholder="C:\images"
                            value={draftAiImageConfig.folderPath || ''}
                            onChange={e => setDraftAiImageConfig(prev => ({ ...prev, folderPath: e.target.value }))}
                            onMouseDown={e => e.stopPropagation()}
                          />
                       </div>
                     </div>
                   )}
                   {field.type === 'aiVideo' && (
                     <div className="mt-2 space-y-2">
                       <div>
                         <label className="block text-[10px] text-gray-500 mb-1">参考图片/视频</label>
                         <div className="relative">
                           <textarea
                             className="w-full text-xs border border-gray-300 rounded p-1 outline-none"
                             value={draftAiVideoConfig.sourceImageTemplate || ''}
                             placeholder="{Image 1} {Video 1}"
                             onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, sourceImageTemplate: e.target.value }))}
                             onMouseDown={e => e.stopPropagation()}
                           />
                           <select 
                             className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                             value=""
                             onChange={e => {
                               if (!e.target.value) return;
                               const curTpl = draftAiVideoConfig.sourceImageTemplate || '';
                               setDraftAiVideoConfig(prev => ({ ...prev, sourceImageTemplate: curTpl + `{${e.target.value}}` }));
                             }}
                           >
                             <option value="">+ 引用</option>
                             {allFields.filter(f => f.id !== field.id && (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo' || f.type === 'url')).map(f => (
                               <option key={f.id} value={f.name}>{f.name}</option>
                             ))}
                           </select>
                         </div>
                       </div>
                       
                       <div className="grid grid-cols-2 gap-2">
                         <div className="flex flex-col">
                            <label className="block text-[10px] text-gray-500 mb-1">清晰度（可引用字段）</label>
                            <div className="flex items-stretch border border-gray-300 bg-white rounded">
                              <div className="relative flex-1 w-0">
                                <select 
                                   className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                   value={draftAiVideoConfig.resolution || '1080P'}
                                   onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, resolution: e.target.value }))}
                                >
                                   {!['360p', '480p', '720p', '1080p', '2k', '4k'].includes((draftAiVideoConfig.resolution || '1080P').toLowerCase()) && (
                                      <option value={draftAiVideoConfig.resolution}>{draftAiVideoConfig.resolution}</option>
                                   )}
                                   <option value="360P">360P</option>
                                   <option value="480P">480P</option>
                                   <option value="720P">720P</option>
                                   <option value="1080P">1080P</option>
                                   <option value="2K">2K</option>
                                   <option value="4K">4K</option>
                                </select>
                                <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                                  <ChevronDown className="w-3 h-3 text-gray-500" />
                                </div>
                              </div>
                              <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                                 <Plus className="w-3 h-3 text-gray-500" />
                                 <select className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value="" onChange={e => { if(e.target.value) { setDraftAiVideoConfig(prev => ({...prev, resolution: `{${e.target.value}}`})); } }}>
                                    <option value="">+ 引用</option>
                                    {allFields.length > 0 && <optgroup label="所有列">
                                      {allFields.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                    </optgroup>}
                                 </select>
                              </div>
                            </div>
                          </div>
                         <div className="flex flex-col">
                            <label className="block text-[10px] text-gray-500 mb-1">比例 (Aspect Ratio)</label>
                            <div className="flex items-stretch border border-gray-300 bg-white rounded">
                              <div className="relative flex-1 w-0">
                                <select 
                                   className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                   value={draftAiVideoConfig.ratio || '16:9'}
                                   onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, ratio: e.target.value }))}
                                >
                                   {!['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '2:3', '3:2'].includes(String(draftAiVideoConfig.ratio || '16:9')) && (
                                      <option value={draftAiVideoConfig.ratio}>{draftAiVideoConfig.ratio}</option>
                                   )}
                                   <option value="16:9">16:9</option>
                                   <option value="9:16">9:16</option>
                                   <option value="1:1">1:1</option>
                                   <option value="4:3">4:3</option>
                                   <option value="3:4">3:4</option>
                                   <option value="21:9">21:9</option>
                                   <option value="2:3">2:3</option>
                                   <option value="3:2">3:2</option>
                                </select>
                                <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                                  <ChevronDown className="w-3 h-3 text-gray-500" />
                                </div>
                              </div>
                              <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                                 <Plus className="w-3 h-3 text-gray-500" />
                                 <select className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value="" onChange={e => { if(e.target.value) { setDraftAiVideoConfig(prev => ({...prev, ratio: `{${e.target.value}}`})); } }}>
                                    <option value="">+ 引用</option>
                                    {allFields.length > 0 && <optgroup label="所有列">
                                      {allFields.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                    </optgroup>}
                                 </select>
                              </div>
                            </div>
                          </div>
                         <div className="flex flex-col">
                            <label className="block text-[10px] text-gray-500 mb-1">生成模式 (Mode)</label>
                            <div className="flex items-stretch border border-gray-300 bg-white rounded">
                              <div className="relative flex-1 w-0">
                                <select 
                                   className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                   value={draftAiVideoConfig.mode || 'fast'}
                                   onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, mode: e.target.value }))}
                                >
                                   {!['auto', 'fast', 'quality'].includes((draftAiVideoConfig.mode || 'fast').toLowerCase()) && (
                                      <option value={draftAiVideoConfig.mode}>{draftAiVideoConfig.mode}</option>
                                   )}
                                   <option value="auto">auto</option>
                                   <option value="fast">fast</option>
                                   <option value="quality">quality</option>
                                </select>
                                <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                                  <ChevronDown className="w-3 h-3 text-gray-500" />
                                </div>
                              </div>
                              <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                                 <Plus className="w-3 h-3 text-gray-500" />
                                 <select className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value="" onChange={e => { if(e.target.value) { setDraftAiVideoConfig(prev => ({...prev, mode: `{${e.target.value}}`})); } }}>
                                    <option value="">+ 引用</option>
                                    {allFields.length > 0 && <optgroup label="所有列">
                                      {allFields.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                    </optgroup>}
                                 </select>
                              </div>
                            </div>
                          </div>
                         {(String(draftAiVideoConfig.modelTemplate || '').trim().toLowerCase() === 'minimax-h3' || !!draftAiVideoConfig.h3Mode) && (
                           <div className="flex flex-col">
                             <label className="block text-[10px] text-gray-500 mb-1">H3 模式（统一 API）</label>
                             <div className="flex items-stretch border border-gray-300 bg-white rounded">
                               <select
                                 className="min-w-0 flex-1 text-xs text-gray-700 p-1 outline-none bg-transparent"
                                 value={draftAiVideoConfig.h3Mode || 'auto'}
                                 onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, h3Mode: e.target.value }))}
                               >
                                 {!['auto', 'shouweizhen', 'cankaosheng'].includes(String(draftAiVideoConfig.h3Mode || 'auto').toLowerCase()) && (
                                   <option value={draftAiVideoConfig.h3Mode}>{draftAiVideoConfig.h3Mode}</option>
                                 )}
                                 <option value="auto">auto</option>
                                 <option value="shouweizhen">shouweizhen</option>
                                 <option value="cankaosheng">cankaosheng</option>
                               </select>
                               <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                                 <Plus className="w-3 h-3 text-gray-500" />
                                 <select className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value="" onChange={e => { if (e.target.value) setDraftAiVideoConfig(prev => ({ ...prev, h3Mode: `{${e.target.value}}` })); }}>
                                   <option value="">+ 引用</option>
                                   {allFields.length > 0 && <optgroup label="所有列">
                                     {allFields.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                   </optgroup>}
                                 </select>
                               </div>
                             </div>
                           </div>
                         )}
                         <div className="flex flex-col">
                            <label className="block text-[10px] text-gray-500 mb-1">时长 (秒)</label>
                            <div className="flex items-stretch border border-gray-300 bg-white rounded">
                              <div className="relative flex-1 w-0">
                                <select 
                                   className="w-full h-full text-xs text-gray-700 p-1 pr-4 outline-none bg-transparent appearance-none"
                                   value={draftAiVideoConfig.duration || '10'}
                                   onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, duration: e.target.value }))}
                                >
                                   {!['3', '5', '8', '10', '15', '20', '25', '30'].includes(String(draftAiVideoConfig.duration || '10')) && (
                                      <option value={draftAiVideoConfig.duration}>{draftAiVideoConfig.duration}</option>
                                   )}
                                    <option value="3">3</option>
                                    <option value="5">5</option>
                                    <option value="8">8</option>
                                   <option value="10">10</option>
                                   <option value="15">15</option>
                                   <option value="20">20</option>
                                   <option value="25">25</option>
                                   <option value="30">30</option>
                                </select>
                                <div className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none">
                                  <ChevronDown className="w-3 h-3 text-gray-500" />
                                </div>
                              </div>
                              <div className="relative w-6 flex items-center justify-center border-l border-gray-200 hover:bg-gray-50 shrink-0">
                                 <Plus className="w-3 h-3 text-gray-500" />
                                 <select className="absolute inset-0 opacity-0 cursor-pointer text-[10px]" value="" onChange={e => { if(e.target.value) { setDraftAiVideoConfig(prev => ({...prev, duration: `{${e.target.value}}`})); } }}>
                                    <option value="">+ 引用</option>
                                    {allFields.length > 0 && <optgroup label="所有列">
                                      {allFields.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
                                    </optgroup>}
                                 </select>
                              </div>
                            </div>
                          </div>
                       </div>
                       
                       <div className="grid grid-cols-2 gap-2">
                         <div className="flex items-center justify-between border border-gray-300 rounded p-1 px-2">
                           <label className="text-[10px] text-gray-700">伴随声音</label>
                           <input type="checkbox" checked={draftAiVideoConfig.sound === 'true'} onChange={e => setDraftAiVideoConfig(prev => ({...prev, sound: e.target.checked ? 'true' : 'false'}))} />
                         </div>
                         <div className="flex items-center justify-between border border-gray-300 rounded p-1 px-2">
                           <label className="text-[10px] text-gray-700">优化提示词</label>
                           <input type="checkbox" checked={draftAiVideoConfig.enhancePrompt === 'true'} onChange={e => setDraftAiVideoConfig(prev => ({...prev, enhancePrompt: e.target.checked ? 'true' : 'false'}))} />
                         </div>
                       </div>
                       
                       <div className="relative mt-2">
                           <label className="block text-[10px] text-gray-500 mb-1">保存的文件名</label>
                           <input 
                             type="text" 
                             className="w-full text-xs border border-gray-300 rounded p-1 pr-[70px] outline-none placeholder:text-gray-300"
                             placeholder="例如: {Task}_{Date}"
                             value={draftAiVideoConfig.filenameTemplate || ''}
                             onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, filenameTemplate: e.target.value }))}
                             onMouseDown={e => e.stopPropagation()}
                           />
                           <select 
                              className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px] h-6 cursor-pointer hover:bg-gray-100"
                              value=""
                              onChange={e => {
                                if (!e.target.value) return;
                                const curTpl = draftAiVideoConfig.filenameTemplate || '';
                                setDraftAiVideoConfig(prev => ({ ...prev, filenameTemplate: curTpl + `{${e.target.value}}` }));
                              }}
                            >
                              <option value="">+ 引用</option>
                              {allFields.filter(f => f.id !== field.id).map(f => (
                                <option key={f.id} value={f.name}>{f.name}</option>
                              ))}
                            </select>
                        </div>
                       
                       <div className="relative mt-2">
                           <label className="block text-[10px] text-gray-500 mb-1">模型 (Model)</label>
                           <div className="flex border border-gray-300 rounded overflow-hidden">
                             <input 
                               type="text" 
                               autoComplete="off"
                            list={`model-suggestions-${field.id}`}
                               className="w-full text-xs p-1 outline-none placeholder:text-gray-300"
                               placeholder="例如: video-v1"
                               value={draftAiVideoConfig.modelTemplate || ''}
                               onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, modelTemplate: e.target.value }))}
                               onMouseDown={e => e.stopPropagation()}
                             />
                             <datalist id={`model-suggestions-${field.id}`}>
                               {getAllConfiguredModels(modelSettings?.video).map((m: string) => (
                                 <option key={m} value={m} />
                               ))}
                             </datalist>
                             <div className="relative border-l border-gray-200 shrink-0">
                                <select 
                                   className="appearance-none bg-gray-50 text-[10px] outline-none px-2 h-full cursor-pointer pr-5 hover:bg-gray-100 transition-colors"
                                   value=""
                                   onChange={e => {
                                     if (!e.target.value) return;
                                     const curTpl = draftAiVideoConfig.modelTemplate || '';
                                     setDraftAiVideoConfig(prev => ({ ...prev, modelTemplate: curTpl + `{${e.target.value}}` }));
                                   }}
                                 >
                                   <option value="">+ 引用</option>
                                   {allFields.filter(f => f.id !== field.id).map(f => (
                                     <option key={f.id} value={f.name}>{f.name}</option>
                                   ))}
                                 </select>
                                 <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 text-gray-500 pointer-events-none" />
                             </div>
                           </div>
                        </div>
                       
                       <div>
                          <label className="block text-[10px] text-gray-500 mb-1">保存目录 (文件夹)</label>
                          <input 
                            type="text" 
                            className="w-full text-xs border border-gray-300 rounded p-1 outline-none placeholder:text-gray-300"
                            placeholder="C:\videos"
                            value={draftAiVideoConfig.folderPath || ''}
                            onChange={e => setDraftAiVideoConfig(prev => ({ ...prev, folderPath: e.target.value }))}
                            onMouseDown={e => e.stopPropagation()}
                          />
                       </div>
                     </div>
                   )}
                   {field.type === 'aiText' && (
                     <div className="mt-2 space-y-2">
                       <div className="relative">
                         <label className="block text-[10px] text-gray-500 mb-1">Skill (显示名，可引用字段)</label>
                         <input
                           type="text"
                           list={`txt-skill-suggestions-${field.id}`}
                           className="w-full text-xs border border-gray-300 rounded p-1 pr-16 outline-none placeholder:text-gray-300"
                           placeholder="例如: MiniMax H3 Prompt Writing 或 {Skill}"
                           title={draftAiTextConfig.skillTemplate || ''}
                           value={draftAiTextConfig.skillTemplate || ''}
                           onChange={e => setDraftAiTextConfig(prev => ({ ...prev, skillTemplate: e.target.value }))}
                           onMouseDown={e => e.stopPropagation()}
                         />
                         <datalist id={`txt-skill-suggestions-${field.id}`}>
                           {availableSkills
                             .filter((skill: any) => skill.enabled && !skill.duplicateDisplayName)
                             .map((skill: any) => (
                               <option key={skill.relativePath || skill.displayName} value={skill.displayName} />
                             ))}
                         </datalist>
                         <select
                           className="absolute bottom-[18px] right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                           value=""
                           onChange={e => {
                             if (!e.target.value) return;
                             const curTpl = draftAiTextConfig.skillTemplate || '';
                             setDraftAiTextConfig(prev => ({ ...prev, skillTemplate: curTpl + `{${e.target.value}}` }));
                           }}
                         >
                           <option value="">+ 引用</option>
                           {allFields.filter(f => f.id !== field.id).map(f => (
                             <option key={f.id} value={f.name}>{f.name}</option>
                           ))}
                         </select>
                         <div className="mt-1 text-[9px] text-gray-400 truncate" title={draftAiTextConfig.skillTemplate || ''}>
                           {draftAiTextConfig.skillTemplate
                             ? (lang === 'en' ? 'Match by Skill display name; an empty referenced field means no Skill.' : '按 Skill 显示名匹配；引用字段为空时保持原智能文本逻辑。')
                             : (lang === 'en' ? 'Optional. Leave empty to keep legacy Smart Text behavior.' : '可选。留空时完全沿用原智能文本逻辑。')}
                         </div>
                       </div>
                       <div>
                         <label className="block text-[10px] text-gray-500 mb-1">参考图片 (引用字段)</label>
                         <div className="relative">
                           <textarea
                             className="w-full text-xs border border-gray-300 rounded p-1 outline-none"
                             value={draftAiTextConfig.sourceImageTemplate || ''}
                             placeholder="{Image 1} {Image 2}"
                             onChange={e => setDraftAiTextConfig(prev => ({ ...prev, sourceImageTemplate: e.target.value }))}
                             onMouseDown={e => e.stopPropagation()}
                           />
                           <select 
                             className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                             value=""
                             onChange={e => {
                               if (!e.target.value) return;
                               const curTpl = draftAiTextConfig.sourceImageTemplate || '';
                               setDraftAiTextConfig(prev => ({ ...prev, sourceImageTemplate: curTpl + `{${e.target.value}}` }));
                             }}
                           >
                             <option value="">+ 引用</option>
                             {allFields.filter(f => f.id !== field.id && (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo' || f.type === 'url')).map(f => (
                               <option key={f.id} value={f.name}>{f.name}</option>
                             ))}
                           </select>
                         </div>
                       </div>
                       <div className="relative">
                          <label className="block text-[10px] text-gray-500 mb-1">文本生成模型 (可引用字段，覆盖默认)</label>
                          <input 
                            type="text" 
                            list={`txt-model-suggestions-${field.id}`}
                            className="w-full text-xs border border-gray-300 rounded p-1 outline-none placeholder:text-gray-300"
                            placeholder="例如: {Model} 或 gpt-4o"
                            value={draftAiTextConfig.modelTemplate || ''}
                            onChange={e => setDraftAiTextConfig(prev => ({ ...prev, modelTemplate: e.target.value }))}
                            onMouseDown={e => e.stopPropagation()}
                          />
                          <datalist id={`txt-model-suggestions-${field.id}`}>
                            {getAllConfiguredModels(modelSettings?.text).map((m: string) => (
                               <option key={m} value={m} />
                            ))}
                          </datalist>
                          <select 
                             className="absolute bottom-1 right-1 text-[10px] border border-gray-200 bg-gray-50 rounded w-[60px]"
                             value=""
                             onChange={e => {
                               if (!e.target.value) return;
                               const curTpl = draftAiTextConfig.modelTemplate || '';
                               setDraftAiTextConfig(prev => ({ ...prev, modelTemplate: curTpl + `{${e.target.value}}` }));
                             }}
                           >
                             <option value="">+ 引用</option>
                             {allFields.filter(f => f.id !== field.id).map(f => (
                               <option key={f.id} value={f.name}>{f.name}</option>
                             ))}
                          </select>
                       </div>
                     </div>
                   )}

                   <div className="mt-3 flex justify-between items-center">
                     <button
                       className="text-xs bg-purple-100 hover:bg-purple-200 text-purple-700 px-2 flex items-center h-7 rounded border border-purple-200 transition-colors"
                       onClick={() => {
                          onGenerateColumn();
                          setShowMenu(false);
                       }}
                     >
                       <Sparkles className="w-3 h-3 mr-1" /> {lang === 'en' ? 'Generate Col' : '生成列数据'}
                     </button>
                     <button 
                       className="text-xs bg-blue-600 text-white px-3 flex items-center h-7 rounded hover:bg-blue-700 transition-colors shadow-sm"
                       onClick={() => {
                         onUpdateField({ prompt: draftPrompt, refFields: draftRefs, aiImageConfig: draftAiImageConfig, aiTextConfig: draftAiTextConfig, aiVideoConfig: draftAiVideoConfig });
                         setShowMenu(false);
                       }}
                     >
                       {lang === 'en' ? 'Confirm' : '确认更改'}
                     </button>
                   </div>
                 </div>
               </div>
             </div>
           )}
           {field.type === 'singleSelect' || field.type === 'multiSelect' ? (
             <div className="border-t border-gray-100 pt-2 text-xs text-gray-500 text-center">
               {lang === 'en' ? '(Options auto-generated currently)' : '(选项会自动为您生成)'}
             </div>
           ) : null}
           <div className="border-t border-gray-100 my-2"></div>
           <button className="w-full flex items-center px-2 py-1.5 text-sm text-red-600 hover:bg-red-50 transition-colors rounded" onClick={() => { onDeleteField(); setShowMenu(false); }}>
              <Trash2 className="w-4 h-4 mr-2" /> {lang === 'en' ? 'Delete Field' : '删除字段'}
           </button>
        </div>
      )}
      
      <div 
        className="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-blue-500 active:bg-blue-600 z-10"
        onClick={e => e.stopPropagation()}
        onMouseDown={handleResizeStart}
      />
    </th>
  );
}


type LargeTextMediaItem = {
  item: any;
  url: string;
  sourceFieldName: string;
  mediaType: DetectedMediaType;
  token: string;
  label: string;
  sequence: number;
  index: number;
};

const getSmartFieldMediaTemplates = (field: Field): string[] => {
  if (field.type === 'aiText') {
    return [String(field.aiTextConfig?.sourceImageTemplate || '')].filter(Boolean);
  }
  if (field.type === 'aiImage') {
    return [String(field.aiImageConfig?.sourceImageTemplate || '')].filter(Boolean);
  }
  if (field.type === 'aiVideo') {
    // 当前视频生成主链路主要使用 sourceImageTemplate，并保留对未来
    // sourceVideoTemplate / sourceAudioTemplate 的兼容读取。
    return [
      String(field.aiVideoConfig?.sourceImageTemplate || ''),
      String(field.aiVideoConfig?.sourceVideoTemplate || ''),
      String(field.aiVideoConfig?.sourceAudioTemplate || ''),
    ].filter(Boolean);
  }
  return [];
};

const getSmartFieldMediaSourceFields = (sourceField: Field, allFields: Field[]): Field[] => {
  const templates = getSmartFieldMediaTemplates(sourceField);
  if (templates.length === 0) return [];

  const firstPosition = new Map<string, number>();
  let offset = 0;
  templates.forEach(template => {
    allFields.forEach(candidate => {
      // 只解析真实可承载媒体的字段，避免普通文本被误当成文件路径。
      if (!['attachment', 'aiImage', 'aiVideo', 'url'].includes(candidate.type)) return;
      const index = template.indexOf(`{${candidate.name}}`);
      if (index < 0) return;
      const position = offset + index;
      const previous = firstPosition.get(candidate.id);
      if (previous === undefined || position < previous) firstPosition.set(candidate.id, position);
    });
    offset += template.length + 1;
  });

  return allFields
    .filter(candidate => firstPosition.has(candidate.id))
    .sort((a, b) => (firstPosition.get(a.id) || 0) - (firstPosition.get(b.id) || 0));
};

const getLargeTextMediaItems = (
  field: Field,
  allFields: Field[],
  record: BaseRecord,
  temporaryReferenceFieldId?: string | null
): LargeTextMediaItem[] => {
  let sourceField: Field | undefined;

  if (field.type === 'aiText') {
    // 智能文本有自己明确配置的媒体引用时，始终优先使用自身媒体上下文。
    // 只有当它完全没有配置任何可用媒体字段时，才允许像普通文本一样
    // 在当前大屏编辑会话中临时继承另一个智能节点的媒体上下文。
    const ownMediaFields = getSmartFieldMediaSourceFields(field, allFields);
    if (ownMediaFields.length > 0) {
      sourceField = field;
    } else if (temporaryReferenceFieldId) {
      const candidate = allFields.find(f => f.id === temporaryReferenceFieldId);
      if (candidate && ['aiText', 'aiImage', 'aiVideo'].includes(candidate.type)) {
        sourceField = candidate;
      }
    }
  } else if (field.type === 'text' && temporaryReferenceFieldId) {
    // 普通文本仅在大屏编辑会话里临时“参考一个智能节点”。
    // 不写回 Field Config，不建立永久依赖。
    const candidate = allFields.find(f => f.id === temporaryReferenceFieldId);
    if (candidate && ['aiText', 'aiImage', 'aiVideo'].includes(candidate.type)) {
      sourceField = candidate;
    }
  }

  if (!sourceField) return [];
  const orderedFields = getSmartFieldMediaSourceFields(sourceField, allFields);
  if (orderedFields.length === 0) return [];

  const counters: Record<DetectedMediaType, number> = { image: 0, video: 0, audio: 0 };
  const result: LargeTextMediaItem[] = [];

  orderedFields.forEach(refField => {
    const rawValue = record[refField.id];
    let items: any[] = [];
    if (refField.type === 'url') {
      if (rawValue) items = [{ url: String(rawValue) }];
    } else {
      items = normalizeAttachmentItems(rawValue);
    }

    items.forEach(item => {
      const url = String(item?.url || '').trim();
      if (!url) return;
      const mediaType = detectExportMediaType(item, url);
      counters[mediaType] += 1;
      const seq = counters[mediaType];
      const token = mediaType === 'audio' ? `<Audio ${seq}>` : mediaType === 'video' ? `<Video ${seq}>` : `<Picture ${seq}>`;
      const label = mediaType === 'audio' ? `Audio ${seq}` : mediaType === 'video' ? `Video ${seq}` : `Picture ${seq}`;
      result.push({ item, url, sourceFieldName: refField.name, mediaType, token, label, sequence: seq, index: result.length });
    });
  });

  return result;
};

const escapeHtmlForLargeEditor = (input: string) => input
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');


const getLargeMediaTheme = (type: DetectedMediaType) => {
  // 与字段表头色板同一认知，但整体下压一档明度，减少大屏编辑时的视觉干扰。
  if (type === 'audio') {
    return {
      border: '#e9d5ff',
      background: '#faf5ff',
      text: '#7e22ce',
      soft: '#f3e8ff',
      badge: '#7e22ce',
      groupLabel: '音频',
      groupLabelEn: 'Audio',
    };
  }
  if (type === 'video') {
    return {
      border: '#fbcfe8',
      background: '#fdf2f8',
      text: '#be185d',
      soft: '#fce7f3',
      badge: '#be185d',
      groupLabel: '视频',
      groupLabelEn: 'Video',
    };
  }
  return {
    border: '#bfdbfe',
    background: '#eff6ff',
    text: '#1d4ed8',
    soft: '#dbeafe',
    badge: '#1d4ed8',
    groupLabel: '图片',
    groupLabelEn: 'Image',
  };
};

const getLargeMediaFallbackIconHtml = (type: DetectedMediaType) => {
  if (type === 'audio') {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  }
  if (type === 'video') {
    return '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" style="display:block"><path d="M8 5v14l11-7z"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:block"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>';
};

const highlightLargeVisualSyntax = (escapedText: string) => {
  return escapedText
    .replace(/(&lt;[^<>\n]+?&gt;)/g, '<strong style="font-weight:700;color:#344054;">$1</strong>')
    .replace(/(\[[^\]\n]+\])/g, '<strong style="font-weight:700;color:#344054;">$1</strong>')
    .replace(/(【[^】\n]+】)/g, '<strong style="font-weight:700;color:#344054;">$1</strong>');
};

const serializeLargeVisualEditor = (root: HTMLElement | null): string => {
  if (!root) return '';

  // v2.6.2 bugfix: contentEditable 在 Chromium 中按 Enter 后，可能把同一段文本改写成
  // `text + <div>next line</div>`、多个 `<div>`，或使用 `<div><br></div>` 表示空行。
  // 旧实现只在 DIV/P 末尾补换行，会丢失“块元素之前”的行边界，并且还会主动删除末尾换行。
  // 这里按浏览器实际的块级行结构重新序列化，同时保留连续空行和末尾 Enter。
  const blockTags = new Set([
    'DIV', 'P', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6'
  ]);

  const hasMediaToken = (el: HTMLElement) =>
    Boolean(el.dataset?.mediaToken || el.querySelector('[data-media-token]'));

  const serializeInlineNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as HTMLElement;
    const token = el.dataset?.mediaToken;
    if (token) return token;
    if (el.tagName === 'BR') return '\n';

    if (blockTags.has(el.tagName)) {
      return serializeContainer(el);
    }

    let out = '';
    el.childNodes.forEach(child => { out += serializeInlineNode(child); });
    return out;
  };

  const serializeContainer = (container: HTMLElement): string => {
    const segments: string[] = [];
    let inlineBuffer = '';

    const flushInline = () => {
      if (inlineBuffer !== '') {
        segments.push(inlineBuffer);
        inlineBuffer = '';
      }
    };

    container.childNodes.forEach(child => {
      const isBlock = child.nodeType === Node.ELEMENT_NODE && blockTags.has((child as HTMLElement).tagName);
      if (!isBlock) {
        inlineBuffer += serializeInlineNode(child);
        return;
      }

      flushInline();
      const block = child as HTMLElement;
      // Chromium 常用空 DIV/P + BR 表示“用户刚按出的空白行”。它应该序列化成空 segment，
      // 由 segments.join('\n') 产生且仅产生一个真实换行。
      const isEmptyVisualLine = (block.textContent || '') === '' && !hasMediaToken(block);
      segments.push(isEmptyVisualLine ? '' : serializeContainer(block));
    });

    if (inlineBuffer !== '' || segments.length === 0) {
      segments.push(inlineBuffer);
    }

    return segments.join('\n');
  };

  return serializeContainer(root).replace(/\r\n?/g, '\n');
};

interface LargeTextEditorModalProps {
  open: boolean;
  field: Field;
  record: BaseRecord;
  allFields: Field[];
  value: string;
  lang: 'en' | 'zh';
  onSave: (value: string) => void;
  onClose: () => void;
  onGenerate?: () => void;
  onPreviewImage: CellProps['onPreviewImage'];
  recordPosition: number;
  recordCount: number;
  initialTemporaryReferenceFieldId?: string | null;
  temporaryReferenceCacheKey?: string;
  onNavigateRow?: (direction: -1 | 1, currentValue: string, temporaryReferenceFieldId: string | null) => void;
}

const LargeTextEditorModal = ({
  open,
  field,
  record,
  allFields,
  value,
  lang,
  onSave,
  onClose,
  onGenerate,
  onPreviewImage,
  recordPosition,
  recordCount,
  initialTemporaryReferenceFieldId = null,
  temporaryReferenceCacheKey,
  onNavigateRow,
}: LargeTextEditorModalProps) => {
  const isAiText = field.type === 'aiText';
  const isPlainText = field.type === 'text';
  const temporaryReferenceFieldOptions = useMemo(
    () => allFields.filter(f => f.id !== field.id && ['aiText', 'aiImage', 'aiVideo'].includes(f.type)),
    [allFields, field.id]
  );
  const aiTextHasOwnMediaReferences = useMemo(
    () => isAiText && getSmartFieldMediaSourceFields(field, allFields).length > 0,
    [isAiText, field, allFields]
  );
  // 普通文本始终可选临时参考；智能文本仅在自身没有配置媒体引用字段时开放。
  const canSelectTemporaryReference = isPlainText || (isAiText && !aiTextHasOwnMediaReferences);
  const [temporaryReferenceFieldId, setTemporaryReferenceFieldId] = useState<string | null>(
    canSelectTemporaryReference ? initialTemporaryReferenceFieldId : null
  );
  const [isTemporaryReferencePinned, setIsTemporaryReferencePinned] = useState<boolean>(() => {
    if (!canSelectTemporaryReference || !temporaryReferenceCacheKey) return false;
    const cached = readTemporaryReferencePin(temporaryReferenceCacheKey);
    return !!cached && cached === initialTemporaryReferenceFieldId;
  });
  const canUseVisualReferences = isAiText || (isPlainText && !!temporaryReferenceFieldId);
  const mediaItems = useMemo(
    () => getLargeTextMediaItems(field, allFields, record, temporaryReferenceFieldId),
    [field, allFields, record, temporaryReferenceFieldId]
  );
  const [draft, setDraft] = useState(String(value ?? ''));
  const [visualMode, setVisualMode] = useState(isAiText || !!initialTemporaryReferenceFieldId);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionPosition, setMentionPosition] = useState<{ left: number; top: number } | null>(null);
  const [thumbMap, setThumbMap] = useState<Record<string, string>>({});
  const visualRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const visualSourceRef = useRef(String(value ?? ''));

  useEffect(() => {
    if (!open) return;
    const nextValue = String(value ?? '');
    visualSourceRef.current = nextValue;
    setDraft(nextValue);

    let cachedReferenceFieldId = canSelectTemporaryReference
      ? readTemporaryReferencePin(temporaryReferenceCacheKey)
      : null;
    if (cachedReferenceFieldId && !temporaryReferenceFieldOptions.some(option => option.id === cachedReferenceFieldId)) {
      writeTemporaryReferencePin(temporaryReferenceCacheKey, null);
      cachedReferenceFieldId = null;
    }

    const requestedReferenceFieldId = canSelectTemporaryReference && initialTemporaryReferenceFieldId && temporaryReferenceFieldOptions.some(option => option.id === initialTemporaryReferenceFieldId)
      ? initialTemporaryReferenceFieldId
      : null;
    const nextTemporaryReferenceFieldId = requestedReferenceFieldId || cachedReferenceFieldId;

    setTemporaryReferenceFieldId(nextTemporaryReferenceFieldId);
    setIsTemporaryReferencePinned(!!cachedReferenceFieldId && nextTemporaryReferenceFieldId === cachedReferenceFieldId);
    setVisualMode(isAiText || !!nextTemporaryReferenceFieldId);
    setMentionQuery(null);
    setMentionPosition(null);
  }, [open, value, isAiText, field.id, record.id, initialTemporaryReferenceFieldId, canSelectTemporaryReference, temporaryReferenceCacheKey, temporaryReferenceFieldOptions]);

  useEffect(() => {
    if (!open || mediaItems.length === 0) return;
    let cancelled = false;
    Promise.all(mediaItems.map(async media => {
      try {
        const thumb = thumbnailCache.get(media.url) || await getOrGenerateThumbnail(media.url);
        return [media.url, thumb || ''] as const;
      } catch {
        return [media.url, ''] as const;
      }
    })).then(entries => {
      if (!cancelled) setThumbMap(Object.fromEntries(entries));
    });
    return () => { cancelled = true; };
  }, [open, mediaItems]);

  const findMediaByToken = (kind: string, n: number) => {
    const normalizedKind = kind.toLowerCase();
    const targetType: DetectedMediaType = normalizedKind === 'audio' ? 'audio' : normalizedKind === 'video' ? 'video' : 'image';
    const typed = mediaItems.filter(m => m.mediaType === targetType);
    return typed[n - 1];
  };

  const visualHtml = (text: string) => {
    const mediaHtml: string[] = [];
    let escaped = escapeHtmlForLargeEditor(text);

    escaped = escaped.replace(/&lt;(Picture|Image|Video|Audio)\s+(\d+)&gt;/gi, (_match, kind, num) => {
      const n = Number(num);
      const media = findMediaByToken(String(kind), n);
      const token = `<${kind} ${n}>`;
      const mediaType: DetectedMediaType = String(kind).toLowerCase() === 'audio'
        ? 'audio'
        : String(kind).toLowerCase() === 'video'
          ? 'video'
          : 'image';
      const theme = getLargeMediaTheme(mediaType);
      const thumb = media ? thumbMap[media.url] : '';
      const fallbackIcon = getLargeMediaFallbackIconHtml(mediaType);
      const url = media?.url || '';
      const label = media?.label || `${kind} ${n}`;
      const placeholder = `__LARGE_MEDIA_${mediaHtml.length}__`;

      mediaHtml.push(
        `<span contenteditable="false" data-media-token="${escapeHtmlForLargeEditor(token)}" data-media-url="${escapeHtmlForLargeEditor(url)}" data-media-type="${mediaType}" style="display:inline-flex;align-items:center;gap:5px;height:28px;margin:1px 2px;padding:2px 8px 2px 3px;border:1px solid ${theme.border};background:${theme.background};color:${theme.text};border-radius:7px;font-weight:600;vertical-align:middle;white-space:nowrap;">` +
        `<span data-media-thumb="1" style="width:24px;height:22px;display:grid;place-items:center;overflow:hidden;border-radius:4px;background:${theme.soft};flex:0 0 24px;">${thumb ? `<img src="${thumb}" style="width:100%;height:100%;object-fit:cover;display:block;"/>` : `<span style="line-height:0;display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:${theme.text};">${fallbackIcon}</span>`}</span>` +
        `<span>${escapeHtmlForLargeEditor(label)}</span>` +
        `</span>`
      );
      return placeholder;
    });

    escaped = highlightLargeVisualSyntax(escaped);
    mediaHtml.forEach((html, index) => {
      escaped = escaped.replace(`__LARGE_MEDIA_${index}__`, html);
    });
    return escaped;
  };

  useEffect(() => {
    if (!open || !visualMode || !visualRef.current) return;
    // 首次进入引用渲染时直接带入已生成的缩略图；不再要求 Raw/Visual 来回切换刷新。
    visualRef.current.innerHTML = visualHtml(visualSourceRef.current);
  }, [open, visualMode, field.id, record.id, mediaItems, thumbMap]);

  useEffect(() => {
    if (!open || !visualMode || !visualRef.current) return;
    visualRef.current.querySelectorAll<HTMLElement>('[data-media-url]').forEach((chip: HTMLElement) => {
      const url = chip.dataset.mediaUrl || '';
      const mediaType = (chip.dataset.mediaType || 'image') as DetectedMediaType;
      const thumb = url ? thumbMap[url] : '';
      if (!thumb) return;
      const slot = chip.querySelector<HTMLElement>('[data-media-thumb]');
      if (!slot || slot.querySelector('img')) return;
      slot.innerHTML = `<img src="${thumb}" style="width:100%;height:100%;object-fit:cover;display:block;"/>`;
      const theme = getLargeMediaTheme(mediaType);
      slot.style.background = theme.soft;
    });
  }, [thumbMap, open, visualMode]);

  const rememberRange = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && visualRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const detectMention = () => {
    if (!visualMode || !visualRef.current) return;
    rememberRange();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !visualRef.current.contains(sel.anchorNode)) {
      setMentionQuery(null);
      setMentionPosition(null);
      return;
    }
    const range = sel.getRangeAt(0).cloneRange();
    range.selectNodeContents(visualRef.current);
    range.setEnd(sel.anchorNode!, sel.anchorOffset);
    const before = range.toString();
    const match = before.match(/@([^@\s]*)$/);
    if (!match) {
      setMentionQuery(null);
      setMentionPosition(null);
      return;
    }

    // @ 菜单跟随当前光标，而不是固定在编辑器左上角。
    // Chromium 的折叠 Range 在行首/行尾偶尔会返回 0 尺寸，因此再用光标前一个字符兜底定位。
    const host = visualRef.current.parentElement;
    if (host) {
      const hostRect = host.getBoundingClientRect();
      const caretRange = sel.getRangeAt(0).cloneRange();
      caretRange.collapse(true);
      const caretRect = caretRange.getBoundingClientRect();
      let caretLeft = caretRect.left;
      let caretTop = caretRect.top;
      let caretBottom = caretRect.bottom;

      if ((!caretRect.width && !caretRect.height) && sel.anchorNode?.nodeType === Node.TEXT_NODE && sel.anchorOffset > 0) {
        const probeRange = document.createRange();
        probeRange.setStart(sel.anchorNode, sel.anchorOffset - 1);
        probeRange.setEnd(sel.anchorNode, sel.anchorOffset);
        const probeRect = probeRange.getBoundingClientRect();
        if (probeRect.width || probeRect.height) {
          caretLeft = probeRect.right;
          caretTop = probeRect.top;
          caretBottom = probeRect.bottom;
        }
      }

      const menuWidth = 320;
      const left = Math.max(8, Math.min(caretLeft - hostRect.left, Math.max(8, hostRect.width - menuWidth - 8)));
      const menuMaxHeight = 360;
      const gap = 6;
      const roomBelow = hostRect.bottom - caretBottom;
      const top = roomBelow >= menuMaxHeight + gap
        ? caretBottom - hostRect.top + gap
        : Math.max(8, caretTop - hostRect.top - menuMaxHeight - gap);
      setMentionPosition({ left, top });
    }
    setMentionQuery(match[1]);
  };

  const insertMediaAtCaret = (media: LargeTextMediaItem) => {
    const editor = visualRef.current;
    if (!editor) return;
    editor.focus();
    const sel = window.getSelection();
    if (!sel) return;
    let range = savedRangeRef.current?.cloneRange();
    if (!range || !editor.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);

    if (range.startContainer.nodeType === Node.TEXT_NODE) {
      const node = range.startContainer as Text;
      const before = node.data.slice(0, range.startOffset);
      const match = before.match(/@([^@\s]*)$/);
      if (match) {
        const start = range.startOffset - match[0].length;
        node.deleteData(start, match[0].length);
        range.setStart(node, start);
        range.collapse(true);
      }
    }

    const chip = document.createElement('span');
    chip.contentEditable = 'false';
    chip.dataset.mediaToken = media.token;
    chip.dataset.mediaUrl = media.url;
    chip.dataset.mediaType = media.mediaType;
    const theme = getLargeMediaTheme(media.mediaType);
    chip.style.cssText = `display:inline-flex;align-items:center;gap:5px;height:28px;margin:1px 2px;padding:2px 8px 2px 3px;border:1px solid ${theme.border};background:${theme.background};color:${theme.text};border-radius:7px;font-weight:600;vertical-align:middle;white-space:nowrap;`;
    const thumb = thumbMap[media.url];
    const fallbackIcon = getLargeMediaFallbackIconHtml(media.mediaType);
    chip.innerHTML = `<span data-media-thumb="1" style="width:24px;height:22px;display:grid;place-items:center;overflow:hidden;border-radius:4px;background:${theme.soft};flex:0 0 24px;">${thumb ? `<img src="${thumb}" style="width:100%;height:100%;object-fit:cover;display:block;"/>` : `<span style="line-height:0;display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:${theme.text};">${fallbackIcon}</span>`}</span><span>${escapeHtmlForLargeEditor(media.label)}</span>`;
    range.insertNode(chip);
    const space = document.createTextNode(' ');
    chip.after(space);
    const nextRange = document.createRange();
    nextRange.setStartAfter(space);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    savedRangeRef.current = nextRange.cloneRange();
    const nextDraft = serializeLargeVisualEditor(editor);
    visualSourceRef.current = nextDraft;
    setDraft(nextDraft);
    setMentionQuery(null);
    setMentionPosition(null);
  };

  const closeAndSave = () => {
    const finalText = visualMode ? serializeLargeVisualEditor(visualRef.current) : draft;
    onSave(finalText);
    onClose();
  };

  const switchMode = (nextVisual: boolean) => {
    if (nextVisual === visualMode) return;
    const currentText = visualMode ? serializeLargeVisualEditor(visualRef.current) : draft;
    visualSourceRef.current = currentText;
    setDraft(currentText);
    setVisualMode(nextVisual);
    setMentionQuery(null);
    setMentionPosition(null);
  };

  const handleTemporaryReferenceChange = (fieldId: string) => {
    const nextId = fieldId || null;
    setTemporaryReferenceFieldId(nextId);
    setMentionQuery(null);
    setMentionPosition(null);

    // 已固定时，切换下拉项就同步更新当前列的临时缓存；选择“不使用”则自动解除固定。
    if (isTemporaryReferencePinned) {
      writeTemporaryReferencePin(temporaryReferenceCacheKey, nextId);
      if (!nextId) setIsTemporaryReferencePinned(false);
    }

    if (!isAiText) setVisualMode(!!nextId);
  };

  const toggleTemporaryReferencePin = () => {
    if (!temporaryReferenceFieldId) return;
    if (isTemporaryReferencePinned) {
      // 解除固定只清缓存，当前大屏仍继续使用当前临时参考，直到用户退出或自行切换。
      writeTemporaryReferencePin(temporaryReferenceCacheKey, null);
      setIsTemporaryReferencePinned(false);
      return;
    }
    writeTemporaryReferencePin(temporaryReferenceCacheKey, temporaryReferenceFieldId);
    setIsTemporaryReferencePinned(true);
  };

  const navigateRow = (direction: -1 | 1) => {
    if (!onNavigateRow) return;
    if (direction < 0 && recordPosition <= 1) return;
    if (direction > 0 && recordPosition >= recordCount) return;
    const finalText = visualMode ? serializeLargeVisualEditor(visualRef.current) : draft;
    onNavigateRow(direction, finalText, temporaryReferenceFieldId);
    onClose();
  };

  const previewItems = mediaItems.map(m => m.item);
  const filteredMentionItems = mentionQuery === null ? [] : mediaItems.filter(m => {
    const q = mentionQuery.toLowerCase();
    return !q || m.label.toLowerCase().includes(q) || m.sourceFieldName.toLowerCase().includes(q) || String(m.item?.name || m.url).toLowerCase().includes(q);
  });

  const mentionGroups = (['image', 'audio', 'video'] as DetectedMediaType[])
    .map(type => ({ type, items: filteredMentionItems.filter(item => item.mediaType === type) }))
    .filter(group => group.items.length > 0);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[2147483000] bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-5" onMouseDown={(e) => { if (e.target === e.currentTarget) closeAndSave(); }}>
      <div
        className="w-[92vw] max-w-[1500px] h-[88vh] min-h-[620px] bg-white rounded-xl shadow-2xl border border-gray-200 overflow-hidden flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          const target = e.target as HTMLElement;
          if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable || !!target.closest('[contenteditable="true"]')) {
            // 文本编辑器的 Enter / Delete / Backspace / Ctrl+A/C/X/V/Z/Y 等全部交还浏览器原生编辑行为。
            e.stopPropagation();
          }
        }}
      >
        <div className="h-12 shrink-0 border-b border-gray-200 px-4 flex items-center gap-3 bg-gray-50/80">
          <Maximize2 className="w-4 h-4 text-gray-500" />
          <div className="font-semibold text-gray-800 truncate">{field.name}</div>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-gray-200 text-gray-500">{isAiText ? (lang === 'en' ? 'Smart Text' : '智能文本') : (lang === 'en' ? 'Text' : '文本')}</span>
          <div className="ml-auto flex items-center gap-2">
            {canSelectTemporaryReference && temporaryReferenceFieldOptions.length > 0 && (
              <div className="h-8 flex items-center gap-1 rounded-md border border-gray-200 bg-white px-1.5">
                <button
                  type="button"
                  onClick={toggleTemporaryReferencePin}
                  disabled={!temporaryReferenceFieldId}
                  aria-pressed={isTemporaryReferencePinned}
                  className={cn(
                    "w-6 h-6 rounded flex items-center justify-center shrink-0 transition-colors",
                    isTemporaryReferencePinned
                      ? "bg-blue-50 text-blue-600 hover:bg-blue-100"
                      : "text-gray-400 hover:text-gray-600 hover:bg-gray-100",
                    !temporaryReferenceFieldId && "opacity-35 cursor-default hover:bg-transparent hover:text-gray-400"
                  )}
                  title={isTemporaryReferencePinned
                    ? (lang === 'en' ? 'Unpin temporary reference for this column' : '解除本列临时参考固定（仅会话缓存）')
                    : (lang === 'en' ? 'Pin temporary reference for this column' : '固定本列临时参考（仅会话缓存，不写入表格）')}
                >
                  <Lock className="w-3.5 h-3.5" />
                </button>
                <span className={cn("text-[10px] shrink-0", isTemporaryReferencePinned ? "text-blue-600" : "text-gray-400")}>{lang === 'en' ? 'Temp reference' : '临时参考'}</span>
                <select
                  value={temporaryReferenceFieldId || ''}
                  onChange={(e) => handleTemporaryReferenceChange(e.target.value)}
                  className="max-w-[220px] min-w-[130px] bg-transparent outline-none text-xs text-gray-700 cursor-pointer"
                  title={lang === 'en' ? 'Temporarily inherit the selected smart field media context' : '临时继承所选智能字段当前行的媒体上下文'}
                >
                  <option value="">{lang === 'en' ? 'None' : '不使用'}</option>
                  {temporaryReferenceFieldOptions.map(refField => (
                    <option key={refField.id} value={refField.id}>
                      {refField.name} · {refField.type === 'aiText' ? (lang === 'en' ? 'Smart Text' : '智能文本') : refField.type === 'aiImage' ? (lang === 'en' ? 'AI Image' : '智能图片') : (lang === 'en' ? 'AI Video' : '智能视频')}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {onNavigateRow && (
              <div className="h-8 flex items-center rounded-md border border-gray-200 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => navigateRow(-1)}
                  disabled={recordPosition <= 1}
                  className="h-full px-2 flex items-center gap-1 text-[11px] text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-default"
                  title={lang === 'en' ? 'Previous row' : '上一行'}
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> {lang === 'en' ? 'Prev' : '上一行'}
                </button>
                <span className="px-2 text-[10px] text-gray-400 border-x border-gray-100">{recordPosition} / {recordCount}</span>
                <button
                  type="button"
                  onClick={() => navigateRow(1)}
                  disabled={recordPosition >= recordCount}
                  className="h-full px-2 flex items-center gap-1 text-[11px] text-gray-500 hover:bg-gray-50 disabled:opacity-30 disabled:cursor-default"
                  title={lang === 'en' ? 'Next row' : '下一行'}
                >
                  {lang === 'en' ? 'Next' : '下一行'} <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {isAiText && onGenerate && (
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const finalText = visualMode ? serializeLargeVisualEditor(visualRef.current) : draft;
                  onSave(finalText);
                  onClose();
                  onGenerate();
                }}
                className="h-8 px-3 rounded-md border border-gray-200 bg-white text-gray-400 hover:bg-gradient-to-r hover:from-purple-500 hover:to-indigo-500 hover:text-white flex items-center gap-1.5 text-xs font-medium transition-all"
              >
                <Sparkles className="w-3.5 h-3.5" /> {lang === 'en' ? 'Regenerate' : '重新生成'}
              </button>
            )}
            <button onClick={closeAndSave} className="w-8 h-8 rounded-md hover:bg-gray-200 text-gray-500 flex items-center justify-center" title={lang === 'en' ? 'Close and save' : '关闭并保存'}><X className="w-4 h-4" /></button>
          </div>
        </div>

        {canUseVisualReferences && mediaItems.length > 0 && (
          <div className="shrink-0 px-5 pt-4 pb-3 border-b border-gray-100 bg-white">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-medium text-gray-500">{lang === 'en' ? 'Referenced media in this row' : '当前行引用媒体'}</div>
              <div className="flex rounded-md border border-gray-200 bg-gray-50 p-0.5">
                <button onClick={() => switchMode(false)} className={cn('px-3 py-1 text-[10px] rounded', !visualMode ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500')}>{lang === 'en' ? 'Raw' : '纯文本'}</button>
                <button onClick={() => switchMode(true)} className={cn('px-3 py-1 text-[10px] rounded', visualMode ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500')}>{lang === 'en' ? 'Visual' : '引用渲染'}</button>
              </div>
            </div>
            <div className="flex items-start gap-2 overflow-x-auto pb-1">
              {mediaItems.map((media, index) => (
                <button
                  key={`${media.url}-${index}`}
                  type="button"
                  onClick={() => onPreviewImage(media.url, previewItems, undefined, record.id, index)}
                  className="group relative w-[72px] shrink-0 text-left"
                  title={`${media.sourceFieldName} · ${media.label}`}
                >
                  <div className={cn(
                    "relative w-[72px] h-[72px] rounded border bg-gray-100 overflow-hidden group-hover:ring-2",
                    media.mediaType === 'image' ? "border-blue-200 group-hover:ring-blue-700/30" :
                    media.mediaType === 'audio' ? "border-purple-200 group-hover:ring-purple-700/30" :
                    "border-pink-200 group-hover:ring-pink-700/30"
                  )}>
                    <div className="relative w-full h-full">
                      <ThumbnailImage path={media.url} alt={media.label} fileIconVariant="large" className="w-full h-full object-cover rounded" />
                      {media.mediaType === 'video' && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/20 rounded pointer-events-none">
                          <Play className="w-5 h-5 text-white/80 fill-white/70 drop-shadow" />
                        </span>
                      )}
                    </div>
                    <span className={cn(
                      "absolute left-1 bottom-1 min-w-[18px] h-[18px] px-1 rounded-full text-white text-[9px] font-bold flex items-center justify-center shadow-sm",
                      media.mediaType === 'image' ? "bg-blue-700" : media.mediaType === 'audio' ? "bg-purple-700" : "bg-pink-700"
                    )}>{media.sequence}</span>
                    {media.item?.cropData && (
                      <span className="absolute top-0.5 right-0.5 bg-black/40 backdrop-blur-sm text-white/90 rounded-[2px] p-[2px]">
                        {media.item.cropData.isOutpaint ? <Expand className="w-2.5 h-2.5" /> : <Crop className="w-2.5 h-2.5" />}
                      </span>
                    )}
                    {media.item?.trimData && getTrimDurationLabel(media.item.trimData) && (
                      <span className="absolute top-0.5 right-0.5 rounded-[3px] bg-black/55 px-1 py-0.5 text-[9px] font-semibold text-white/85 backdrop-blur-sm">
                        ↻ {getTrimDurationLabel(media.item.trimData)}
                      </span>
                    )}
                  </div>
                  <div className={cn(
                    "mt-1 text-[10px] font-medium truncate",
                    media.mediaType === 'image' ? "text-blue-700" : media.mediaType === 'audio' ? "text-purple-700" : "text-pink-700"
                  )}>{media.label}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {canUseVisualReferences && mediaItems.length === 0 && (
          <div className="shrink-0 px-5 py-3 border-b border-gray-100 flex items-center justify-between">
            <span className="text-[11px] text-gray-400">{isAiText ? (lang === 'en' ? 'No referenced media in this row.' : '当前行未引入媒体附件。') : (lang === 'en' ? 'The selected smart field has no media context in this row.' : '当前行所选智能节点没有可用媒体。')}</span>
            <div className="flex rounded-md border border-gray-200 bg-gray-50 p-0.5">
              <button onClick={() => switchMode(false)} className={cn('px-3 py-1 text-[10px] rounded', !visualMode ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500')}>{lang === 'en' ? 'Raw' : '纯文本'}</button>
              <button onClick={() => switchMode(true)} className={cn('px-3 py-1 text-[10px] rounded', visualMode ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500')}>{lang === 'en' ? 'Visual' : '引用渲染'}</button>
            </div>
          </div>
        )}

        <div className="relative flex-1 min-h-0 p-5 bg-gray-50/40">
          {!visualMode || !canUseVisualReferences ? (
            <textarea
              autoFocus
              value={draft}
              onChange={(e) => { setDraft(e.target.value); visualSourceRef.current = e.target.value; }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault();
                  onSave(draft);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  closeAndSave();
                }
              }}
              className="w-full h-full resize-none rounded-lg border border-gray-200 bg-white px-5 py-4 outline-none focus:ring-0 focus:border-gray-200 text-[14px] leading-7 text-gray-800 font-mono shadow-sm"
              spellCheck={false}
            />
          ) : (
            <div className="relative h-full">
              <div
                ref={visualRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                onInput={() => {
                  const nextValue = serializeLargeVisualEditor(visualRef.current);
                  visualSourceRef.current = nextValue;
                  setDraft(nextValue);
                  detectMention();
                }}
                onKeyUp={(e) => { rememberRange(); detectMention(); if (e.key === 'Escape') { setMentionQuery(null); setMentionPosition(null); } }}
                onMouseUp={rememberRange}
                onFocus={rememberRange}
                onScroll={() => { if (mentionQuery !== null) detectMention(); }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    onSave(serializeLargeVisualEditor(visualRef.current));
                  } else if (e.key === 'Escape' && mentionQuery === null) {
                    e.preventDefault();
                    closeAndSave();
                  }
                }}
                className="w-full h-full overflow-auto rounded-lg border border-gray-200 bg-white px-5 py-4 outline-none focus:ring-0 focus:border-gray-200 text-[14px] leading-7 text-gray-800 font-mono shadow-sm whitespace-pre-wrap break-words"
              />
              {mentionQuery !== null && filteredMentionItems.length > 0 && (
                <div
                  className="absolute w-[320px] max-h-[360px] overflow-auto rounded-lg border border-gray-200 bg-white shadow-xl z-20 p-1.5"
                  style={{ left: mentionPosition?.left ?? 8, top: mentionPosition?.top ?? 8 }}
                >
                  <div className="px-2 py-1.5 text-[10px] uppercase tracking-wide text-gray-400">{lang === 'en' ? 'Insert referenced media' : '插入引用媒体'}</div>
                  {mentionGroups.map((group, groupIndex) => {
                    const theme = getLargeMediaTheme(group.type);
                    return (
                      <div key={group.type}>
                        {groupIndex > 0 && <div className="h-px bg-gray-100 my-1" />}
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: theme.text }}>
                          {lang === 'en' ? theme.groupLabelEn : theme.groupLabel}
                        </div>
                        {group.items.map((media, index) => (
                          <button
                            key={`${media.url}-mention-${group.type}-${index}`}
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                            onClick={() => insertMediaAtCaret(media)}
                            className="w-full flex items-center gap-2 p-2 rounded-md hover:bg-gray-50 text-left"
                          >
                            <div
                              className="w-10 h-8 rounded border overflow-hidden shrink-0 flex items-center justify-center"
                              style={{ borderColor: theme.border, background: theme.soft, color: theme.text }}
                            >
                              {media.mediaType === 'audio' ? (
                                // @ 菜单尺寸很小，且已有“音频”分类与文字标签：这里只保留干净的音频色块，不叠加遮罩/音符。
                                <span className="block w-full h-full bg-gradient-to-br from-slate-800 to-indigo-900" />
                              ) : (
                                // @ 菜单里的图片/视频只展示缩略图本身；视频不再额外叠加半透明遮罩和播放符号。
                                <ThumbnailImage path={media.url} alt={media.label} className="w-full h-full object-cover" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium truncate" style={{ color: theme.text }}>{media.label}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="h-9 shrink-0 border-t border-gray-200 bg-white px-5 flex items-center text-[10px] text-gray-400">
          <span>{draft.length.toLocaleString()} {lang === 'en' ? 'characters' : '字符'}</span>
          {canUseVisualReferences && <span className="ml-4">{lang === 'en' ? 'Visual mode: type @ to insert media.' : '引用渲染：输入 @ 可插入当前参考媒体。'}</span>}
          <span className="ml-auto">Ctrl / Cmd + S</span>
        </div>
      </div>
    </div>,
    document.body
  );
};

interface CellProps {
  key?: React.Key;
  tableId: string;
  record: BaseRecord;
  field: Field;
  isActive: boolean;
  forceEdit?: boolean;
  isGeneratingCol?: boolean;
  searchQuery?: string;
  isSearchMatch?: boolean;
  isSearchMatchActive?: boolean;
  onActivate: () => void;
  onChange: (value: any) => void;
  onBlur: () => void;
  onPreviewImage: (url: string, items?: any[], onUpdate?: (newItems: any[]) => void, sourceRecordId?: string, preferredIndex?: number, sourceFieldId?: string) => void;
  allFields: Field[];
  modelSettings: any;
  heightClass: string;
  onUpdateField: (updates: Partial<Field>) => void;
  isSelectedBox: boolean;
  isCutBox: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseEnter: () => void;
  onActivateNextRow: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onBatchAIGenerate?: () => void;
  frozenLeftOffset?: number;
  isFrozenLast?: boolean;
  lang?: 'en' | 'zh';
  globalAttachmentPropsMap?: Map<string, AttachmentReviewProps>;
  isLinked?: boolean;
  isLinkedTop?: boolean;
  isLinkedBottom?: boolean;
  recordPosition: number;
  recordCount: number;
  largeTextOpenRequest?: { temporaryReferenceFieldId?: string | null };
  onConsumeLargeTextOpenRequest?: () => void;
  onNavigateLargeTextRow?: (direction: -1 | 1, currentValue: string, temporaryReferenceFieldId: string | null) => void;
}

const Cell = React.memo(
function Cell({ tableId, record, field, isActive, forceEdit, isGeneratingCol, searchQuery, isSearchMatch, isSearchMatchActive, onActivate, onChange, onBlur, onPreviewImage, allFields, modelSettings, heightClass, onUpdateField, isSelectedBox, isCutBox, onMouseDown, onMouseEnter, onActivateNextRow, onContextMenu, onBatchAIGenerate, frozenLeftOffset, isFrozenLast, lang = 'zh', globalAttachmentPropsMap, isLinked, isLinkedTop, isLinkedBottom, recordPosition, recordCount, largeTextOpenRequest, onConsumeLargeTextOpenRequest, onNavigateLargeTextRow }: CellProps) {
  const value = record[field.id];
  const isElectron = !!((window as any).electronAPI || (window as any).electron);
  
  const [isEditingMode, setIsEditingMode] = useState(false);
  const [expandedLayer,setExpandedLayer]=useState('');

  const [localText, setLocalText] = useState('');
  const [isLargeTextEditorOpen, setIsLargeTextEditorOpen] = useState(false);
  const [largeTextInitialValue, setLargeTextInitialValue] = useState('');
  const [largeTextTemporaryReferenceFieldId, setLargeTextTemporaryReferenceFieldId] = useState<string | null>(null);
  const temporaryReferenceCacheKey = getTemporaryReferencePinStorageKey(tableId, field.id);

  useEffect(() => {
    if (!isActive) setIsEditingMode(false);
  }, [isActive]);

  useEffect(() => {
    if (forceEdit && isActive && !isEditingMode) {
      if (['text', 'aiText', 'url', 'number', 'date'].includes(field.type)) {
         const v = typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
         setLocalText(String(v ?? ''));
      }
      setIsEditingMode(true);
    }
  }, [forceEdit, isActive, isEditingMode, field.type, value]);

  useEffect(() => {
    if (!isEditingMode && (field.type === 'text' || field.type === 'url' || field.type === 'aiText' || field.type === 'number' || field.type === 'date')) {
      const v = typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
      setLocalText(String(v ?? ''));
    }
  }, [isEditingMode, value, field.type]);

  // 行间切换大屏编辑时必须在浏览器绘制前接管下一行的弹窗。
  // 若使用普通 useEffect，会先绘制一帧“旧弹窗已关闭、下一行弹窗尚未打开”的表格，
  // Electron/Chromium 下表现为整屏闪一下；layout effect 可让交接在同一帧内完成。
  React.useLayoutEffect(() => {
    if (!largeTextOpenRequest || !['text', 'aiText'].includes(field.type)) return;
    const current = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
    setLargeTextInitialValue(current);
    setLargeTextTemporaryReferenceFieldId(largeTextOpenRequest.temporaryReferenceFieldId || readTemporaryReferencePin(temporaryReferenceCacheKey));
    setLocalText(current);
    setIsEditingMode(false);
    setIsLargeTextEditorOpen(true);
    onConsumeLargeTextOpenRequest?.();
  }, [largeTextOpenRequest]);
  
  const latestLocalTextRef = useRef(localText);
  latestLocalTextRef.current = localText;
  
  useEffect(() => {
     if (!isEditingMode) return;
     if (field.type !== 'text' && field.type !== 'url' && field.type !== 'aiText' && field.type !== 'number' && field.type !== 'date') return;
     const v = typeof value === 'object' && value !== null ? JSON.stringify(value) : value;
     if (String(v ?? '') === latestLocalTextRef.current) return;
     
     const handler = setTimeout(() => {
        let finalVal: any = latestLocalTextRef.current;
        if (field.type === 'number') {
           finalVal = finalVal === '' ? null : Number(finalVal);
        }
        onChange(finalVal);
     }, 300);
     return () => clearTimeout(handler);
  }, [localText, isEditingMode, onChange, field.type, value]);

  const ref = useClickOutside(() => {
    if (isActive) {
       if (isEditingMode && (field.type === 'text' || field.type === 'url' || field.type === 'aiText')) {
          onChange(localText);
       }
       onBlur();
       setIsEditingMode(false);
    }
  });
  
  useEffect(() => {
    if (!isActive) setIsEditingMode(false);
  }, [isActive]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  React.useLayoutEffect(() => {
    if (textareaRef.current && isEditingMode && ['text', 'aiText', 'url'].includes(field.type)) {
      const el = textareaRef.current;
      el.style.height = 'auto'; // Reset height
      const scrollHeight = el.scrollHeight;
      
      let minHeightPx = 40;
      if (heightClass === 'h-[56px]') minHeightPx = 56;
      else if (heightClass === 'h-[80px]') minHeightPx = 80;
      else if (heightClass === 'h-[120px]') minHeightPx = 120;

      let newHeight = Math.max(minHeightPx, scrollHeight);
      if (newHeight > 200) newHeight = 200;
      
      el.style.height = `${newHeight + 2}px`; // +2 for borders since it's absolutely positioned at -1
    }
  }, [localText, isEditingMode, field.type, heightClass]);

  const handleAIGenerate = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onBatchAIGenerate) onBatchAIGenerate();
  };

  const openLargeTextEditor = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const current = isEditingMode
      ? localText
      : (typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? ''));
    if (isEditingMode) onChange(current);
    setLargeTextInitialValue(current);
    setLargeTextTemporaryReferenceFieldId(readTemporaryReferencePin(temporaryReferenceCacheKey));
    setLocalText(current);
    setIsEditingMode(false);
    onActivate();
    setIsLargeTextEditorOpen(true);
  };

  const saveLargeTextEditor = (nextValue: string) => {
    setLargeTextInitialValue(nextValue);
    setLocalText(nextValue);
    onChange(nextValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isActive) return;
    const target = e.target as HTMLElement;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable || !!target.closest('[contenteditable="true"]')) {
      // 原生文本编辑区域不交给单元格层处理，保证 Enter / Backspace / Delete / Ctrl+A/C/X/V/Z/Y 等正常。
      return;
    }
    if (e.key === 'Enter' && !isEditingMode) {
      e.preventDefault();
      setIsEditingMode(true);
    } else if (e.key === 'Escape' && isEditingMode) {
      setIsEditingMode(false);
      // Let it stay active, but not editing
      e.stopPropagation();
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && !isEditingMode) {
      e.preventDefault();
      onChange(''); // clear cell
    }
  };

  // Just render based on field type
  const renderContent = () => {
    if (isActive && isEditingMode) {
      if (field.type === 'person') {
        return (
          <PersonSelectPopup 
            value={value} 
            onChange={(val) => { onChange(val); setIsEditingMode(false); onBlur(); }} 
            onClose={() => setIsEditingMode(false)} 
            onUpdateField={onUpdateField}
          />
        );
      }
      if (field.type === 'aiText') {
        let displayValue = value;
        if (typeof value === 'object' && value !== null) {
          displayValue = JSON.stringify(value);
        }
        return (
          <div className="flex h-full w-full relative">
            <textarea
              ref={textareaRef}
              autoFocus
              onFocus={(e) => {
                const len = e.target.value.length;
                e.target.setSelectionRange(len, len);
              }}
              className="flex-1 w-full px-2 py-1.5 outline-none bg-white resize-none overflow-y-auto ring-[1.5px] ring-blue-500 ring-inset"
              value={localText}
              onChange={(e) => setLocalText(e.target.value)}
              onBlur={() => {
                onChange(localText);
                setIsEditingMode(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                   onChange(localText);
                   setIsEditingMode(false);
                   e.stopPropagation();
                }
                if (e.key === 'Enter') {
                   if (e.altKey) {
                     e.preventDefault();
                     const el = e.target as HTMLTextAreaElement;
                     const start = el.selectionStart;
                     const end = el.selectionEnd;
                     const nt = localText.substring(0, start) + '\n' + localText.substring(end);
                     setLocalText(nt);
                     setTimeout(() => {
                       el.selectionStart = el.selectionEnd = start + 1;
                     }, 0);
                   } else if (!e.shiftKey) {
                     e.preventDefault();
                     onChange(localText);
                     setIsEditingMode(false);
                     onActivateNextRow();
                     e.stopPropagation();
                   }
                }
              }}
              style={{ position: 'absolute', zIndex: 30, left: -1, right: -1, top: -1, boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)' }}
            />
          </div>
        );
      }
      if (field.type === 'text' || field.type === 'url') {
        return (
          <textarea
            ref={textareaRef}
            autoFocus
            onFocus={(e) => {
              const len = e.target.value.length;
              e.target.setSelectionRange(len, len);
            }}
            className="w-full px-2 py-1.5 outline-none bg-white resize-none overflow-y-auto absolute z-30 shadow-[0_4px_6px_-1px_rgb(0,0,0,0.1),0_2px_4px_-2px_rgb(0,0,0,0.1)] border-none ring-[1.5px] ring-blue-500 ring-inset"
            value={localText}
            onChange={(e) => setLocalText(e.target.value)}
            onBlur={() => {
              onChange(localText);
              setIsEditingMode(false);
            }}
            style={{ left: -1, right: -1, top: -1 }}
            onKeyDown={(e) => {
               if (e.key === 'Escape') {
                  onChange(localText);
                  setIsEditingMode(false);
                  e.stopPropagation();
               }
               if (e.key === 'Enter') {
                  if (e.altKey) {
                    e.preventDefault();
                    const el = e.target as HTMLTextAreaElement;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const nt = localText.substring(0, start) + '\n' + localText.substring(end);
                    setLocalText(nt);
                    setTimeout(() => {
                      el.selectionStart = el.selectionEnd = start + 1;
                    }, 0);
                  } else if (!e.shiftKey) {
                    e.preventDefault();
                    onChange(localText);
                    setIsEditingMode(false);
                    onActivateNextRow();
                    e.stopPropagation();
                  }
               }
            }}
          />
        );
      }
      if (field.type === 'number') {
        return (
          <input
            autoFocus
            type="number"
            className="w-full h-full px-2 outline-none bg-white text-right absolute z-30 shadow-[0_4px_6px_-1px_rgb(0,0,0,0.1),0_2px_4px_-2px_rgb(0,0,0,0.1)] border-none ring-[1.5px] ring-blue-500 ring-inset"
            value={localText}
            onChange={(e) => {
              setLocalText(e.target.value);
            }}
            onBlur={(e) => {
              const val = e.target.value === '' ? null : Number(e.target.value);
              onChange(val);
              setIsEditingMode(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const val = (e.target as HTMLInputElement).value === '' ? null : Number((e.target as HTMLInputElement).value);
                onChange(val);
                setIsEditingMode(false);
                onActivateNextRow();
                e.stopPropagation();
              } else if (e.key === 'Escape') {
                setIsEditingMode(false);
                e.stopPropagation();
              }
            }}
            style={{ left: -1, right: -1, top: -1, height: 'calc(100% + 2px)' }}
          />
        );
      }
      if (field.type === 'date') {
        return (
          <input
            autoFocus
            type="date"
            className="w-full h-full px-2 outline-none bg-white absolute z-30 shadow-[0_4px_6px_-1px_rgb(0,0,0,0.1),0_2px_4px_-2px_rgb(0,0,0,0.1)] border-none ring-[1.5px] ring-blue-500 ring-inset"
            value={localText}
            onChange={(e) => setLocalText(e.target.value)}
            onBlur={(e) => {
              onChange(e.target.value);
              setIsEditingMode(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onChange((e.target as HTMLInputElement).value);
                setIsEditingMode(false);
                onActivateNextRow();
                e.stopPropagation();
              } else if (e.key === 'Escape') {
                setIsEditingMode(false);
                e.stopPropagation();
              }
            }}
            style={{ left: -1, right: -1, top: -1, height: 'calc(100% + 2px)' }}
          />
        );
      }
      if (field.type === 'singleSelect' || field.type === 'multiSelect') {
        const isMulti = field.type === 'multiSelect';
        const ids = isMulti ? (Array.isArray(value) ? value : (value ? [value] : [])) : (value ? [value] : []);
        return (
          <SelectCellEditor 
            field={field} 
            ids={ids}
            lang={lang}
            isMulti={isMulti}
            onChange={onChange} 
            onClose={() => setIsEditingMode(false)} 
            onUpdateField={onUpdateField}
            onBlur={onBlur}
          />
        );
      }
      if (field.type === 'checkbox') {
         // Checkbox edits instantly
         return (
          <div className="flex h-full items-center justify-center bg-white cursor-pointer ring-[1.5px] ring-blue-500 ring-inset z-30 relative" onClick={() => { onChange(!value); setIsEditingMode(false); onBlur(); }}>
            <input type="checkbox" checked={!!value} readOnly className="w-4 h-4 cursor-pointer" />
          </div>
        );
      }
      if (field.type === 'attachment' || field.type === 'aiImage' || field.type === 'aiVideo') {
        return (
          <AttachmentCellEditor 
            value={value} 
            onChange={onChange} 
            onClose={() => setIsEditingMode(false)}
            onPreview={(url, items, update, preferredIndex) => onPreviewImage(url, items, update, record.id, preferredIndex, field.id)}
            globalAttachmentPropsMap={globalAttachmentPropsMap}
          />
        );
      }
    }

    // Read only view
    switch (field.type) {
      case 'attachment': {
        let fileItems: any[] = [];
        if (Array.isArray(value)) {
          fileItems = value.map((v: any) => {
             const base = typeof v === 'string' ? { url: v } : v;
             const { mappedUrl, ...cleanV } = base;
             const itemObj = cleanV.url ? cleanV : { url: cleanV.name || '', ...cleanV };
             const globalProps = !itemObj.layer && globalAttachmentPropsMap?.get(normalizeAttachmentKey(itemObj.url));
             return globalProps ? { ...itemObj, ...globalProps } : itemObj;
          });
        } else if (typeof value === 'string' && value.trim() !== '') {
          fileItems = value.split(',').map(s => {
             const url = s.trim();
             const globalProps = globalAttachmentPropsMap?.get(normalizeAttachmentKey(url));
             return globalProps ? { url, ...globalProps } : { url };
          });
        } else if (typeof value === 'object' && value !== null) {
          const base = typeof value === 'string' ? { url: value } : value;
          const { mappedUrl, ...cleanV } = base as any;
          const itemObj = cleanV.url ? cleanV : { url: cleanV.name || '', ...cleanV };
          const globalProps = !itemObj.layer && globalAttachmentPropsMap?.get(normalizeAttachmentKey(itemObj.url));
          fileItems = [globalProps ? { ...itemObj, ...globalProps } : itemObj];
        }
        
        let imgSizeClass = 'h-[24px] w-[24px]';
        const groups=layerSets(fileItems);
        let containerHeightClass = 'h-[26px]';
        if (heightClass === 'h-[40px]') { imgSizeClass = 'h-[28px] w-[28px]'; containerHeightClass = 'h-[30px]'; }
        else if (heightClass === 'h-[56px]') { imgSizeClass = 'h-[44px] w-[44px]'; containerHeightClass = 'h-[46px]'; }
        else if (heightClass === 'h-[80px]') { imgSizeClass = 'h-[68px] w-[68px]'; containerHeightClass = 'h-[70px]'; }
        else if (heightClass === 'h-[120px]') { imgSizeClass = 'h-[108px] w-[108px]'; containerHeightClass = 'h-[110px]'; }

        return (
          <div 
             className={cn("px-1 h-full flex items-center cursor-pointer flex-wrap gap-1 relative",groups.has(expandedLayer)?'py-0.5':'py-1')}
             onClick={(e) => { e.stopPropagation(); onActivate(); if (isActive) setIsEditingMode(true); }}
          >
             {fileItems.length === 0 ? (
               <div className="text-gray-300 w-full text-center">+</div>
             ) : (
               <div className={`flex items-center gap-1 overflow-x-auto w-full ${groups.has(expandedLayer) ? 'h-full [scrollbar-width:none]' : containerHeightClass}`}>
                  {renderLayerStrip(fileItems,groups,expandedLayer,(item, i) => {
                    const siblings=groups.get(item.layer?.group);
                    const expanded=!!siblings&&expandedLayer===item.layer.group;
                    if(siblings&&item.layer.order&&!expanded)return null;
                    const size=Number(imgSizeClass.match(/\d+/)?.[0]);
                    if (item.type === 'networkJob') {
                       return (
                         <div key={i} className={`flex items-center justify-center shrink-0 border border-gray-200 bg-blue-50/50 rounded ${imgSizeClass}`} title={`Job ID: ${item.jobId}`}>
                           <Sparkles className="w-3.5 h-3.5 text-blue-500 animate-pulse" />
                         </div>
                       );
                    }
                    const path = item.url;
                    let fullUrl = fullImageBlobCache.get(path) || (path.startsWith('/') || path.match(/^[a-zA-Z]:[\\/]/) || path.startsWith('\\\\') ? `file://${path}` : path);
                    const pendingCount = item.annotations?.filter((a: any) => a.status === 'pending').length || 0;
                    const resolvedCount = item.annotations?.filter((a: any) => a.status === 'resolved').length || 0;
                    const approvedCount = item.annotations?.filter((a: any) => a.status === 'approved').length || 0;
                    
                    return (
                      <div data-layer-id={expanded?item.layer?.id:undefined} key={item.layer?.id||i} className="relative group/img-item shrink-0">
                        {siblings&&!item.layer.order&&<LayerBadge list={siblings} expanded={expanded} size={size} toggle={()=>setExpandedLayer(expanded?'':item.layer.group)} refresh={()=>refreshLayerGroup(siblings).catch(e=>alert(e.message))}/>} 
                        <ThumbnailImage 
                          path={path}
                          alt={path.split('/').pop()?.split('\\').pop() || 'image'} 
                          fileIconVariant={heightClass === 'h-[80px]' || heightClass === 'h-[120px]' ? 'large' : heightClass === 'h-[56px]' ? 'regular' : 'compact'}
                          className={`${imgSizeClass} object-cover rounded border border-gray-200 bg-gray-100 cursor-pointer`} 
                          title={path}
                          onClick={(e) => { 
                            e.stopPropagation();
                            if (isProfessionalMedia(path, item.type) && !isInlinePreviewableProfessionalMedia(path, item.type)) void openMediaInConfiguredApp(path);
                            else onPreviewImage(fullUrl, fileItems, (newItems) => onChange(newItems), record.id, i, field.id);
                          }}
                        />
                        {item.cropData && (
                          <div className="absolute top-0.5 right-0.5 bg-black/40 backdrop-blur-sm text-white/90 rounded-[2px] p-[2px] text-[10px] flex items-center justify-center pointer-events-none">
                            {item.cropData.isOutpaint ? <Expand className="w-2.5 h-2.5" /> : <Crop className="w-2.5 h-2.5" />}
                          </div>
                        )}
                        {item.trimData && getTrimDurationLabel(item.trimData) && (
                          <div className="absolute bottom-0.5 right-0.5 z-10 rounded-[3px] bg-black/55 px-1 py-[1px] text-[9px] font-semibold leading-none text-white/85 backdrop-blur-sm pointer-events-none">
                            ↻ {getTrimDurationLabel(item.trimData)}
                          </div>
                        )}
                        {(field.type === 'aiVideo' || item.url.match(/\.(mp4|webm|mov)$/i)) && (
                           <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/20 rounded">
                              <Play className="w-4 h-4 text-white/90 drop-shadow-md fill-white/90" />
                           </div>
                        )}
                        {(pendingCount > 0 || resolvedCount > 0 || approvedCount > 0) && (
                          <div className="absolute -top-1 -right-1 flex gap-0.5 z-10 pointer-events-none drop-shadow-md">
                             {pendingCount > 0 && <span className="bg-red-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                             {resolvedCount > 0 && <span className="bg-yellow-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                             {approvedCount > 0 && <span className="bg-green-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                          </div>
                        )}
                        {item.rating > 0 && (
                          <div style={siblings && !item.layer.order && size<44 ? {paddingInline:0,gap:0,zoom:0.75}:undefined} className="absolute bottom-0 left-0 flex items-center gap-0.5 z-10 pointer-events-none bg-black/40 backdrop-blur-sm rounded-tr px-1 py-0.5">
                             <Star className="w-2.5 h-2.5 fill-yellow-400 text-yellow-400" />
                             <span className="text-[10px] text-white font-bold leading-none">{item.rating}</span>
                          </div>
                        )}
                        <div className="absolute top-0.5 right-0.5 bg-white/80 text-gray-700 rounded p-0.5 opacity-0 group-hover/img-item:opacity-100 flex items-center gap-1 shadow-sm z-10 transition-opacity">
                          {isElectron && (
                             <button onClick={(e) => {
                               e.stopPropagation();
                               if(siblings&&!expanded) siblings.slice(1).forEach((s:any)=>void openMediaInConfiguredApp(s.url));
                               else void openMediaInConfiguredApp(path);
                             }} title={getMediaFileInfo(path, item.type).appKind === 'vector' ? 'Open in vector app' : 'Edit in Photoshop'}>
                                <Palette className={cn('w-3.5 h-3.5 text-gray-500', getMediaFileInfo(path, item.type).appKind === 'vector' ? 'hover:text-orange-500' : 'hover:text-indigo-500')} />
                             </button>
                          )}
                          <button onClick={(e) => { e.stopPropagation(); void copyMediaToClipboardMagic(item, expanded ? undefined : siblings); }} title={siblings ? (expanded ? '复制单张' : '复制整组') : 'Copy'}>
                             <Copy className="w-3.5 h-3.5 hover:text-blue-500" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if(siblings && !confirm('移除此图片并解除该组关联？其他图片会保留。'))return;
                              const updated = fileItems.filter((_,idx)=>idx!==i).map(v=>siblings&&siblings.includes(v)?stripLayer(v):v);
                              onChange(updated.length > 0 ? updated : '');
                            }}
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5 hover:text-red-500 text-gray-500" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
               </div>
             )}
          </div>
        );
      }
      case 'aiVideo':
      case 'aiImage': {
        let fileItems: any[] = [];
        if (Array.isArray(value)) {
          fileItems = value.map((v: any) => {
             const base = typeof v === 'string' ? { url: v } : v;
             const { mappedUrl, ...cleanV } = base;
             const itemObj = cleanV.url ? cleanV : { url: cleanV.name || '', ...cleanV };
             const globalProps = !itemObj.layer && globalAttachmentPropsMap?.get(normalizeAttachmentKey(itemObj.url));
             return globalProps ? { ...itemObj, ...globalProps } : itemObj;
          });
        } else if (typeof value === 'string' && value.trim() !== '') {
          fileItems = value.split(',').map(s => {
             const url = s.trim();
             const globalProps = globalAttachmentPropsMap?.get(normalizeAttachmentKey(url));
             return globalProps ? { url, ...globalProps } : { url };
          });
        }
        
        let imgSizeClass = 'h-[24px] w-[24px]';
        const groups=layerSets(fileItems);
        let containerHeightClass = 'h-[26px]';
        if (heightClass === 'h-[40px]') { imgSizeClass = 'h-[28px] w-[28px]'; containerHeightClass = 'h-[30px]'; }
        else if (heightClass === 'h-[56px]') { imgSizeClass = 'h-[44px] w-[44px]'; containerHeightClass = 'h-[46px]'; }
        else if (heightClass === 'h-[80px]') { imgSizeClass = 'h-[68px] w-[68px]'; containerHeightClass = 'h-[70px]'; }
        else if (heightClass === 'h-[120px]') { imgSizeClass = 'h-[108px] w-[108px]'; containerHeightClass = 'h-[110px]'; }

        const networkJobItems = fileItems.filter(isNetworkJobCellItem);
        const completedMediaItems = fileItems.filter(item => !isNetworkJobCellItem(item));
        const showFullGenerating = isGeneratingCol || (networkJobItems.length > 0 && completedMediaItems.length === 0);

        return (
          <div className={cn("px-1 h-full flex flex-col justify-center relative group/ai w-full overflow-hidden",groups.has(expandedLayer)?'py-0.5':'py-1')}>
             {showFullGenerating ? (
               <div className="flex items-center gap-1.5 text-blue-500 font-medium text-xs px-1">
                 <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                 <FlowJobLabel jobs={networkJobItems} />
               </div>
             ) : fileItems.length > 0 ? (
               <div className={`flex items-center gap-1 overflow-x-auto w-full ${groups.has(expandedLayer) ? 'h-full [scrollbar-width:none]' : containerHeightClass}`}>
                  {renderLayerStrip(fileItems,groups,expandedLayer,(item, i) => {
                    const siblings=groups.get(item.layer?.group);
                    const expanded=!!siblings&&expandedLayer===item.layer.group;
                    if(siblings&&item.layer.order&&!expanded)return null;
                    const size=Number(imgSizeClass.match(/\d+/)?.[0]);
                    if (item.type === 'networkJob') {
                       return (
                         <div key={i} className={`flex flex-col items-center justify-center shrink-0 border border-gray-200 bg-blue-50/50 rounded ${imgSizeClass}`} title={`Job ID: ${item.jobId}`}>
                           <Sparkles className="w-3.5 h-3.5 text-blue-500 animate-pulse" />
                           <FlowJobLabel jobs={[item]} compact />
                         </div>
                       );
                    }
                    const path = item.url;
                    let fullUrl = fullImageBlobCache.get(path) || (path.startsWith('/') || path.match(/^[a-zA-Z]:[\\/]/) || path.startsWith('\\\\') ? `file://${path}` : path);
                    const pendingCount = item.annotations?.filter((a: any) => a.status === 'pending').length || 0;
                    const resolvedCount = item.annotations?.filter((a: any) => a.status === 'resolved').length || 0;
                    const approvedCount = item.annotations?.filter((a: any) => a.status === 'approved').length || 0;

                    return (
                      <div data-layer-id={expanded?item.layer?.id:undefined} key={item.layer?.id||i} className="relative group/img-item shrink-0">
                        {siblings&&!item.layer.order&&<LayerBadge list={siblings} expanded={expanded} size={size} toggle={()=>setExpandedLayer(expanded?'':item.layer.group)} refresh={()=>refreshLayerGroup(siblings).catch(e=>alert(e.message))}/>} 
                        <ThumbnailImage 
                          path={path}
                          alt="ai-generated" 
                          fileIconVariant={heightClass === 'h-[80px]' || heightClass === 'h-[120px]' ? 'large' : heightClass === 'h-[56px]' ? 'regular' : 'compact'}
                          className={`${imgSizeClass} object-cover rounded border border-gray-200 bg-gray-100 cursor-pointer`} 
                          title={path}
                          onClick={(e) => { 
                            e.stopPropagation();
                            if (isProfessionalMedia(path, item.type) && !isInlinePreviewableProfessionalMedia(path, item.type)) void openMediaInConfiguredApp(path);
                            else onPreviewImage(fullUrl, fileItems, (newItems) => onChange(newItems), record.id, i, field.id);
                          }}
                        />
                        {item.cropData && (
                          <div className="absolute top-0.5 right-0.5 bg-black/40 backdrop-blur-sm text-white/90 rounded-[2px] p-[2px] text-[10px] flex items-center justify-center pointer-events-none">
                            {item.cropData.isOutpaint ? <Expand className="w-2.5 h-2.5" /> : <Crop className="w-2.5 h-2.5" />}
                          </div>
                        )}
                        {item.trimData && getTrimDurationLabel(item.trimData) && (
                          <div className="absolute bottom-0.5 right-0.5 z-10 rounded-[3px] bg-black/55 px-1 py-[1px] text-[9px] font-semibold leading-none text-white/85 backdrop-blur-sm pointer-events-none">
                            ↻ {getTrimDurationLabel(item.trimData)}
                          </div>
                        )}
                        {(field.type === 'aiVideo' || item.url.match(/\.(mp4|webm|mov)$/i)) && (
                           <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/20 rounded">
                              <Play className="w-4 h-4 text-white/90 drop-shadow-md fill-white/90" />
                           </div>
                        )}
                        {(pendingCount > 0 || resolvedCount > 0 || approvedCount > 0) && (
                          <div className="absolute -top-1 -right-1 flex gap-0.5 z-10 pointer-events-none drop-shadow-md">
                             {pendingCount > 0 && <span className="bg-red-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                             {resolvedCount > 0 && <span className="bg-yellow-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                             {approvedCount > 0 && <span className="bg-green-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                          </div>
                        )}
                        {item.rating > 0 && (
                          <div style={siblings && !item.layer.order && size<44 ? {paddingInline:0,gap:0,zoom:0.75}:undefined} className="absolute bottom-0 left-0 flex items-center gap-0.5 z-10 pointer-events-none bg-black/40 backdrop-blur-sm rounded-tr px-1 py-0.5">
                             <Star className="w-2.5 h-2.5 fill-yellow-400 text-yellow-400" />
                             <span className="text-[10px] text-white font-bold leading-none">{item.rating}</span>
                          </div>
                        )}
                        <div className="absolute top-0.5 right-0.5 bg-white/80 text-gray-700 rounded p-0.5 opacity-0 group-hover/img-item:opacity-100 flex items-center gap-1 shadow-sm z-10 transition-opacity">
                          {isElectron && (
                             <button onClick={(e) => {
                               e.stopPropagation();
                               if(siblings&&!expanded) siblings.slice(1).forEach((s:any)=>void openMediaInConfiguredApp(s.url));
                               else void openMediaInConfiguredApp(path);
                             }} title={getMediaFileInfo(path, item.type).appKind === 'vector' ? 'Open in vector app' : 'Edit in Photoshop'}>
                                <Palette className={cn('w-3.5 h-3.5 text-gray-500', getMediaFileInfo(path, item.type).appKind === 'vector' ? 'hover:text-orange-500' : 'hover:text-indigo-500')} />
                             </button>
                          )}
                          <button onClick={(e) => { e.stopPropagation(); void copyMediaToClipboardMagic(item, expanded ? undefined : siblings); }} title={siblings ? (expanded ? '复制单张' : '复制整组') : 'Copy'}>
                             <Copy className="w-3.5 h-3.5 hover:text-blue-500" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if(siblings && !confirm('移除此图片并解除该组关联？其他图片会保留。'))return;
                              const updated = fileItems.filter((_,idx)=>idx!==i).map(v=>siblings&&siblings.includes(v)?stripLayer(v):v);
                              onChange(updated.length > 0 ? updated : '');
                            }}
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5 hover:text-red-500 text-gray-500" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
               </div>
             ) : (
                <div className="text-gray-300 w-full text-center text-xs italic opacity-0 group-hover/ai:opacity-100 transition-opacity">Empty</div>
             )}
             
             {!isGeneratingCol && isActive && (
                <button 
                  onMouseDown={handleAIGenerate} 
                  className="absolute right-1 top-1.5 p-1 rounded bg-white shadow-sm hover:bg-gradient-to-r hover:from-purple-500 hover:to-indigo-500 hover:text-white text-gray-400 opacity-0 group-hover/ai:opacity-100 transition-all z-10 border border-gray-200"
                  title="Generate AI Image"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </button>
             )}
          </div>
        );
      }
      case 'rating': {
        const rating = parseInt(value) || 0;
        return (
          <div className="flex h-full items-center justify-start px-2 cursor-pointer gap-0.5" onClick={(e) => { e.stopPropagation(); onActivate(); }}>
            {[1, 2, 3, 4, 5].map(v => (
              <Star 
                key={v} 
                className={cn("w-4 h-4 transition-colors", rating >= v ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300 hover:text-gray-400')} 
                onClick={(e) => { e.stopPropagation(); onChange(rating === v ? 0 : v); onActivate(); }}
              />
            ))}
          </div>
        );
      }
      case 'checkbox':
        return (
          <div className="flex h-full items-center justify-center cursor-pointer" onClick={(e) => { e.stopPropagation(); onChange(!value); onActivate(); }}>
             <input type="checkbox" checked={!!value} readOnly className="w-4 h-4 pointer-events-none text-blue-500 rounded focus:ring-0 focus:outline-none" />
          </div>
        );
      case 'singleSelect': {
        const val = Array.isArray(value) ? value[0] : value;
        const option = field.options?.find(o => o.id === val);
        return (
          <div className="flex items-center h-full px-2 cursor-pointer" onClick={() => { onActivate(); if (isActive) setIsEditingMode(true); }}>
            {option ? (
               <span className={cn("inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-medium truncate max-w-full", option.color)}>
                 <HighlightedText text={option.name} query={searchQuery} />
               </span>
            ) : null}
          </div>
        );
      }
      case 'multiSelect': {
        const ids = Array.isArray(value) ? value : (value ? [value] : []);
        return (
          <div className="flex items-center h-full px-2 gap-1 overflow-hidden cursor-pointer" onClick={() => { onActivate(); if (isActive) setIsEditingMode(true); }}>
            {ids.length > 0 ? ids.map((id: string) => {
              const option = field.options?.find(o => o.id === id);
              if (!option) return null;
              return (
                <span key={id} className={cn("inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-medium shrink-0", option.color)}>
                  <HighlightedText text={option.name} query={searchQuery} />
                </span>
              );
            }) : null}
          </div>
        );
      }
      case 'number':
        return <div className="px-2 h-full flex items-center justify-end truncate"><HighlightedText text={String(value ?? '')} query={searchQuery} /></div>;
      case 'url':
        return (
          <div className="px-2 py-1 h-full flex flex-col justify-center w-full overflow-hidden">
            {value ? <a href={value} target="_blank" rel="noreferrer" className="text-blue-500 hover:underline whitespace-normal break-all overflow-hidden text-sm leading-tight w-full" style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: heightClass === 'h-[120px]' ? 5 : heightClass === 'h-[80px]' ? 3 : heightClass === 'h-[56px]' ? 2 : 1 }} onClick={(e) => { e.stopPropagation(); window.open(value, '_blank'); }}><HighlightedText text={String(value)} query={searchQuery} /></a> : null}
          </div>
        );
      case 'person': {
        const displayValue = typeof value === 'string' ? value : (value ? JSON.stringify(value) : '');
        return (
           <div className="px-2 h-full flex items-center truncate space-x-1.5 cursor-pointer" onClick={() => { onActivate(); if (isActive) setIsEditingMode(true); }}>
             {displayValue ? (
               <>
                 <div className="w-5 h-5 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 text-[10px] font-bold shrink-0">
                   {typeof value === 'string' ? value.charAt(0).toUpperCase() : '?'}
                 </div>
                 <span className="truncate"><HighlightedText text={displayValue} query={searchQuery} /></span>
               </>
             ) : null}
           </div>
        );
      }
      case 'aiText': {
        let displayValue = value;
        if (typeof value === 'object' && value !== null) {
          displayValue = JSON.stringify(value);
        } else if (value == null) {
          displayValue = '';
        }
        
        if (isGeneratingCol) {
          return (
            <div className="px-2 h-full flex items-center gap-1.5 text-blue-500 font-medium text-xs">
              <Sparkles className="w-3.5 h-3.5 animate-pulse" />
              <span>Generating...</span>
            </div>
          );
        }

        return (
          <div className="px-2 py-1 h-full flex flex-col justify-center relative group/ai w-full overflow-hidden">
            <span className="whitespace-normal break-all overflow-hidden text-sm leading-tight w-full pr-6" style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: heightClass === 'h-[120px]' ? 5 : heightClass === 'h-[80px]' ? 3 : heightClass === 'h-[56px]' ? 2 : 1 }}><HighlightedText text={String(displayValue)} query={searchQuery} /></span>
            {!isGeneratingCol && isActive && (
               <button onMouseDown={handleAIGenerate}
                 className="absolute right-1 top-1.5 p-1 rounded bg-white shadow-sm hover:bg-gradient-to-r hover:from-purple-500 hover:to-indigo-500 hover:text-white text-gray-400 transition-all z-10 border border-gray-200"
                 title={lang === 'en' ? 'Generate again' : '再次生成'}
               >
                 <Sparkles className="w-3.5 h-3.5" />
               </button>
            )}
            {isGeneratingCol && <span className="absolute right-2 top-2 text-[10px] text-gray-400">Gen...</span>}
          </div>
        );
      }
      case 'formula': {
        let displayValue: any = '';
        try {
          // Fallback to the globally exposed computeFormulaValue 
          // wait, we don't have it imported here. I can just write it here or export it from App.tsx. 
          // Wait, App.tsx is importing Grid, so Grid cannot import App. But wait, `import { computeFormulaValue } from '../App'` might cause circular dependency?
          // Let's implement the same logic here.
          if (field.prompt) {
            let formulaStr = field.prompt;
            const variableNames: string[] = [];
            const variableValues: any[] = [];
            
            if (field.refFields) {
              field.refFields.forEach(refId => {
                const refField = allFields.find(f => f.id === refId);
                if (refField) {
                  const rawVal = record[refId];
                  let valToUse = rawVal;
                  if (refField.type === 'singleSelect' || refField.type === 'multiSelect') {
                    if (rawVal) {
                      const valArray = Array.isArray(rawVal) ? rawVal : (typeof rawVal === 'string' ? rawVal.split(',').map(s=>s.trim()) : [rawVal]);
                      const mapped = valArray.map(v => refField.options?.find((o:any) => o.id === v)?.name || v);
                      valToUse = mapped.length === 1 && !Array.isArray(rawVal) && refField.type === 'singleSelect' ? mapped[0] : mapped.join(', ');
                    }
                  }

                  const varName = 'VAR_' + refId.replace(/[^a-zA-Z0-9]/g, '_');
                  const safeFieldName = refField.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                  formulaStr = formulaStr.replace(new RegExp(`{${safeFieldName}}`, 'g'), varName);
                  variableNames.push(varName);
                  variableValues.push(valToUse === undefined || valToUse === null ? '' : valToUse);
                }
              });
            }

            let jsFormula = formulaStr;
            if (jsFormula.startsWith('=')) {
              jsFormula = jsFormula.substring(1).replace(/&/g, '+');
            }

            try {
              const fn = new Function(...variableNames, `return (${jsFormula});`);
              displayValue = fn(...variableValues);
            } catch (jsErr) {
              // fallback loop
              let legacyStr = field.prompt;
              const contextData: any = {};
              if (field.refFields) {
                field.refFields.forEach(refId => {
                  const refField = allFields.find(f => f.id === refId);
                  if (refField) {
                    const safeFieldName = refField.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    legacyStr = legacyStr.replace(new RegExp(`{${safeFieldName}}`, 'g'), refField.name);
                    const rawVal = record[refId];
                    let valToUse = rawVal;
                    if (refField.type === 'singleSelect') {
                      valToUse = refField.options?.find((o: any) => o.id === rawVal)?.name || rawVal;
                    } else if (refField.type === 'multiSelect' && Array.isArray(rawVal)) {
                      valToUse = rawVal.map((id: string) => refField.options?.find((o: any) => o.id === id)?.name || id).join(', ');
                    }
                    const numVal = parseFloat(valToUse as string);
                    contextData[refField.name] = !isNaN(numVal) ? numVal : valToUse || '';
                  }
                });
              }
              displayValue = Parser.evaluate(legacyStr, contextData);
            }
          }
        } catch (e) {
          displayValue = '#ERROR';
        }

        if (displayValue == null) displayValue = '';
        
        if (isActive && isEditingMode) {
          return (
            <div className="flex h-full w-full relative">
              <textarea
                readOnly
                autoFocus
                onFocus={(e) => {
                  const len = e.target.value.length;
                  e.target.setSelectionRange(len, len);
                }}
                className="flex-1 w-full px-2 py-1.5 outline-none bg-white resize-none overflow-y-auto ring-[1.5px] ring-blue-500 ring-inset cursor-text"
                value={String(displayValue)}
                onBlur={() => {
                  setIsEditingMode(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' || (!e.shiftKey && e.key === 'Enter')) {
                     setIsEditingMode(false);
                     e.stopPropagation();
                  }
                }}
                style={{ position: 'absolute', zIndex: 30, left: -1, right: -1, top: -1, boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)' }}
              />
            </div>
          );
        }

        return (
          <div className="px-2 py-1 h-full flex flex-col justify-center relative w-full overflow-hidden select-none cursor-pointer text-gray-700 italic" onClick={() => { onActivate(); if (isActive) setIsEditingMode(true); }} title="Double click to expand">
            <span className="whitespace-normal break-all overflow-hidden text-sm leading-tight w-full font-medium" style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: heightClass === 'h-[120px]' ? 5 : heightClass === 'h-[80px]' ? 3 : heightClass === 'h-[56px]' ? 2 : 1 }}><HighlightedText text={String(displayValue)} query={searchQuery} /></span>
          </div>
        );
      }
      default: {
        let displayValue = value;
        if (typeof value === 'object' && value !== null) {
          displayValue = JSON.stringify(value);
        } else if (value == null) {
          displayValue = '';
        }
        return (
          <div className={cn("px-2 py-1 h-full flex flex-col justify-center w-full overflow-hidden select-none", field.type === 'text' && "pr-6")}>
            <span className="whitespace-normal break-all overflow-hidden text-sm leading-tight w-full" style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: heightClass === 'h-[120px]' ? 5 : heightClass === 'h-[80px]' ? 3 : heightClass === 'h-[56px]' ? 2 : 1 }}><HighlightedText text={String(displayValue)} query={searchQuery} /></span>
          </div>
        );
      }
    }
  };

  return (
    <td
      id={`cell-${record.id}-${field.id}`}
      ref={ref}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onDragOver={(e) => {
         if ((field.type === 'attachment' || field.type === 'aiImage' || field.type === 'aiVideo') && (isActive || isSelectedBox)) {
           e.preventDefault();
           e.stopPropagation();
         }
      }}
      onDrop={(e) => {
         if ((field.type === 'attachment' || field.type === 'aiImage' || field.type === 'aiVideo') && (isActive || isSelectedBox)) {
           e.preventDefault();
           e.stopPropagation();
           if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
             const files = Array.from(e.dataTransfer.files).filter((file: any) => isSupportedAttachmentFile(file));
             if (files.length > 0) {
               let existingItems: any[] = [];
               if (Array.isArray(value)) {
                 existingItems = [...value];
               } else if (typeof value === 'string' && value.trim() !== '') {
                 existingItems = value.split(',').map(s => ({ url: s.trim() }));
               } else if (typeof value === 'object' && value !== null) {
                 existingItems = [value];
               }

               const fileObjects = files.map((file: any) => {
                 const pathStr = (window as any).electronAPI?.getPathForFile?.(file) || (window as any).electron?.getPathForFile?.(file) || file.path || file.name;
                 getOrGenerateThumbnail(pathStr, file);
                 if (!pathStr.startsWith('/') && !pathStr.match(/^[a-zA-Z]:[\\/]/) && !pathStr.startsWith('\\\\')) {
                   fullImageBlobCache.set(pathStr, URL.createObjectURL(file));
                 }
                 return { url: pathStr, name: file.name, type: file.type || undefined, format: getMediaFileInfo(file.name, file.type).extension || undefined };
               });

               const newValue = [...existingItems, ...fileObjects];
               onChange(newValue);
             }
           }
         }
      }}
      onMouseDown={(e) => {
         // Only select box if not in edit mode, otherwise allow text selection
         if (!isEditingMode) {
             e.preventDefault(); // Prevents text selection while dragging to select cells
             onMouseDown(e);
         }
      }}
      onMouseEnter={() => {
         if (!isEditingMode) onMouseEnter();
      }}
      onContextMenu={onContextMenu}
      onClick={(e) => {
        if (!isActive) {
           onActivate();
        } else {
           // If it's already active and not editing, we don't automatically edit unless requested (or double clicked)
        }
      }}
      onDoubleClick={() => {
         if (!isEditingMode) setIsEditingMode(true);
      }}
      className={cn(
        "border-b border-r border-gray-200 relative p-0 transition-colors cursor-cell group/cell group-hover:bg-gray-50",
        heightClass,
        isSelectedBox && !isEditingMode ? "bg-[#ebf4ff] group-hover:bg-[#e1effe]" : (isSearchMatch && !isEditingMode ? "bg-blue-100" : "bg-white"),
        isSearchMatchActive && !isEditingMode && "ring-[2px] ring-blue-400 z-10",
        isCutBox && !isEditingMode && "opacity-50 ring-1 ring-dashed ring-gray-400 ring-inset",
        isActive && !isEditingMode && "ring-[1.5px] ring-blue-500 ring-inset z-20 outline-none",
        frozenLeftOffset !== undefined ? (isActive ? "sticky z-[32]" : "sticky z-[31]") : "",
        isFrozenLast && frozenLeftOffset !== undefined ? "shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]" : ""
      )}
      data-cell-editing={isEditingMode ? 'true' : undefined}
      style={{ left: frozenLeftOffset }}
    >
      {isLinked && !isEditingMode && !isActive && !isSelectedBox && (
          <div className="absolute inset-0 pointer-events-none z-[11]" style={{
             boxShadow: [
               'inset 1px 0 0 0 #c084fc', 
               'inset -1px 0 0 0 #c084fc',
               isLinkedTop ? 'inset 0 1px 0 0 #c084fc' : '',
               isLinkedBottom ? 'inset 0 -1px 0 0 #c084fc' : ''
             ].filter(Boolean).join(', ')
          }}></div>
      )}
      {renderContent()}
      {(field.type === 'text' || field.type === 'aiText') && !isEditingMode && (
        <button
          type="button"
          onMouseDown={openLargeTextEditor}
          className={cn(
            // Keep the cell action below frozen-column stacking layers (frozen cells start at z-[31]).
            // Otherwise a text cell hidden underneath a frozen media cell can leak this hover button above it.
            "cell-large-editor-button absolute right-1 bottom-1 z-[25] w-5 h-5 rounded bg-gray-100/85 text-gray-500 hover:text-blue-600 hover:bg-gray-200 flex items-center justify-center transition-colors",
            isActive ? "opacity-100" : "opacity-0 group-hover/cell:opacity-100"
          )}
          title={lang === 'en' ? 'Open large text editor' : '展开大屏编辑'}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      )}
      {isLargeTextEditorOpen && (
        <LargeTextEditorModal
          open={isLargeTextEditorOpen}
          field={field}
          record={record}
          allFields={allFields}
          value={largeTextInitialValue}
          lang={lang}
          onSave={saveLargeTextEditor}
          onClose={() => setIsLargeTextEditorOpen(false)}
          onGenerate={field.type === 'aiText' && onBatchAIGenerate ? () => onBatchAIGenerate() : undefined}
          onPreviewImage={onPreviewImage}
          recordPosition={recordPosition}
          recordCount={recordCount}
          initialTemporaryReferenceFieldId={largeTextTemporaryReferenceFieldId}
          temporaryReferenceCacheKey={temporaryReferenceCacheKey}
          onNavigateRow={onNavigateLargeTextRow}
        />
      )}
      {isLinkedTop && (
         <div className="absolute top-0 left-0 bg-purple-400 text-white rounded-br px-0.5 py-0.5 pointer-events-none z-[12] opacity-80" title={lang === 'en' ? 'Linked cell' : '联动单元格'}>
            <Link className="w-2.5 h-2.5" />
         </div>
      )}
    </td>
  );
}, (prev, next) => {
  const baseEqual = prev.tableId === next.tableId &&
    prev.field === next.field &&
    prev.record[prev.field.id] === next.record[next.field.id] &&
    prev.isActive === next.isActive &&
    prev.forceEdit === next.forceEdit &&
    prev.isGeneratingCol === next.isGeneratingCol &&
    prev.searchQuery === next.searchQuery &&
    prev.isSearchMatch === next.isSearchMatch &&
    prev.isSearchMatchActive === next.isSearchMatchActive &&
    prev.heightClass === next.heightClass &&
    prev.isSelectedBox === next.isSelectedBox &&
    prev.isCutBox === next.isCutBox &&
    prev.frozenLeftOffset === next.frozenLeftOffset &&
    prev.isFrozenLast === next.isFrozenLast &&
    prev.lang === next.lang &&
    prev.isLinked === next.isLinked &&
    prev.isLinkedTop === next.isLinkedTop &&
    prev.isLinkedBottom === next.isLinkedBottom &&
    prev.recordPosition === next.recordPosition &&
    prev.recordCount === next.recordCount &&
    prev.largeTextOpenRequest === next.largeTextOpenRequest &&
    prev.modelSettings === next.modelSettings;
    
  if (!baseEqual) return false;
  
  if (['attachment', 'aiImage', 'aiVideo'].includes(prev.field.type) && prev.globalAttachmentPropsMap !== next.globalAttachmentPropsMap) {
      const val = prev.record[prev.field.id];
      if (val) {
         let urls: string[] = [];
         if (Array.isArray(val)) urls = val.map((v: any) => typeof v === 'string' ? v : v.url);
         else if (typeof val === 'string') urls = val.split(',').map((s: string) => s.trim());
         else if (typeof val === 'object') urls = [val.url];
         
         for (const u of urls) {
            if (u) {
               const pVal = prev.globalAttachmentPropsMap?.get(normalizeAttachmentKey(u));
               const nVal = next.globalAttachmentPropsMap?.get(normalizeAttachmentKey(u));
               if (JSON.stringify(pVal) !== JSON.stringify(nVal)) return false;
            }
         }
      }
  }
  return true;
});


const MOCK_USERS = [
  { id: 'Alice', name: 'Alice', email: 'alice@example.com' },
  { id: 'Bob', name: 'Bob', email: 'bob@example.com' },
  { id: 'Charlie', name: 'Charlie', email: 'charlie@example.com' },
  { id: 'David', name: 'David', email: 'david@example.com' },
  { id: 'Eve', name: 'Eve', email: 'eve@example.com' },
];

function PersonSelectPopup({ value, onChange, onClose, onUpdateField }: { value: any, onChange: (v: any) => void, onClose: () => void, onUpdateField?: (u: Partial<Field>) => void }) {
  const [query, setQuery] = useState('');
  
  const filtered = MOCK_USERS.filter(o => o.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="absolute top-full left-0 mt-1 w-56 bg-white rounded-lg shadow-[0_4px_12px_rgba(0,0,0,0.15)] border border-gray-200 z-50 p-1 flex flex-col">
       <input 
          autoFocus
          className="w-full text-sm px-2 py-1.5 mb-1 outline-none border-b border-gray-100 bg-transparent placeholder-gray-400" 
          placeholder="Search members"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
               if (filtered.length > 0) {
                 onChange(filtered[0].id);
               } else if (query.trim()) {
                 onChange(query.trim());
               }
            }
          }}
       />
       <div className="max-h-48 overflow-y-auto">
         {filtered.length > 0 ? (
           filtered.map(opt => (
              <div 
                key={opt.id} 
                className="px-2 py-2 text-sm cursor-pointer hover:bg-gray-100 rounded flex items-center space-x-2"
                onClick={(e) => { e.stopPropagation(); onChange(opt.id); }}
              >
                <div className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 text-xs font-bold shrink-0">
                   {opt.name.charAt(0).toUpperCase()}
                </div>
                <div className="flex flex-col">
                   <span className="truncate leading-none">{opt.name}</span>
                   <span className="truncate text-gray-400 text-xs mt-0.5">{opt.email}</span>
                </div>
              </div>
           ))
         ) : query.trim() ? (
           <div 
              className="px-2 py-2 text-sm cursor-pointer hover:bg-blue-50 rounded flex items-center space-x-2 text-blue-600 font-medium"
              onClick={(e) => { e.stopPropagation(); onChange(query.trim()); }}
           >
              <div className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 text-xs font-bold shrink-0">
                 {query.trim().charAt(0).toUpperCase()}
              </div>
              <div className="flex flex-col">
                 <span className="truncate leading-none">Assign to "{query}"</span>
                 <span className="truncate text-gray-400 text-xs mt-0.5">External user</span>
              </div>
           </div>
         ) : (
           <div className="px-2 py-2 text-xs text-gray-400 text-center">No matching members</div>
         )}
       </div>
    </div>
  );
}

function SelectCellEditor({ field, ids, isMulti, onChange, onClose, onUpdateField, onBlur, lang }: { field: Field, ids: string[], isMulti: boolean, onChange: (v: any) => void, onClose: () => void, onUpdateField?: (u: Partial<Field>) => void, onBlur: () => void, lang?: 'en' | 'zh' }) {
  const [query, setQuery] = useState('');
  const options = field.options || [];
  const filtered = options.filter(o => o.name.toLowerCase().includes(query.toLowerCase()));

  const toggleOption = (id: string) => {
    if (isMulti) {
      if (ids.includes(id)) {
        onChange(ids.filter(x => x !== id));
      } else {
        onChange([...ids, id]);
        setQuery('');
      }
    } else {
      onChange(id);
      onClose();
      onBlur();
    }
  };

  const handleCreateOption = () => {
    if (!query.trim()) return;
    const newId = 'opt_' + Math.random().toString(36).substring(2, 9);
    const newColor = ['text-blue-700 bg-blue-100', 'text-green-700 bg-green-100', 'text-amber-700 bg-amber-100', 'text-purple-700 bg-purple-100', 'text-pink-700 bg-pink-100'][options.length % 5];
    const newOption = { id: newId, name: query.trim(), color: newColor };
    if (onUpdateField) onUpdateField({ options: [...options, newOption] });
    
    if (isMulti) {
      onChange([...ids, newId]);
      setQuery('');
    } else {
      onChange(newId);
      onClose();
      onBlur();
    }
  };

  return (
    <>
      <div 
        className="flex items-center h-full w-full px-2 gap-1 flex-wrap overflow-y-auto bg-white z-30 ring-1 ring-blue-500 absolute top-0 left-0"
        style={{ minHeight: '100%' }}
        onClick={(e) => e.stopPropagation()}
      >
        {ids.map(id => {
          const option = options.find(o => o.id === id);
          if (!option) return null;
          return (
            <span key={id} className={cn("inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-medium shrink-0", option.color)}>
              {option.name}
              <button 
                className="ml-1 text-black/50 hover:text-black focus:outline-none flex-shrink-0"
                onClick={(e) => {
                   e.stopPropagation();
                   if (isMulti) {
                     onChange(ids.filter(x => x !== id));
                   } else {
                     onChange(null);
                   }
                }}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          );
        })}
        <input 
          autoFocus 
          className="flex-1 min-w-[50px] bg-transparent outline-none text-sm placeholder-gray-400 py-1" 
          placeholder={ids.length ? "" : (lang === 'en' ? "Find an option" : "搜索选项")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
               if ((e.nativeEvent as KeyboardEvent).isComposing) return;
               e.preventDefault();

               const trimmedQuery = query.trim();
               if (!trimmedQuery) {
                 // 保留旧习惯：没有输入搜索文字时，Enter 仍可选择当前列表第一项。
                 if (filtered.length > 0) toggleOption(filtered[0].id);
                 return;
               }

               // v2.6.2 bugfix: Enter 只在“名称完全相同”时关联旧标签。
               // 模糊过滤结果只用于鼠标选择；例如已有 A，输入 AI + Enter 必须创建 AI，不能误选 A。
               const normalizedQuery = trimmedQuery.toLocaleLowerCase();
               const exactMatch = options.find(opt => opt.name.trim().toLocaleLowerCase() === normalizedQuery);
               if (exactMatch) {
                 toggleOption(exactMatch.id);
               } else {
                 handleCreateOption();
               }
            } else if (e.key === 'Escape') {
               onClose();
               onBlur();
            } else if (e.key === 'Backspace' && query === '' && ids.length > 0) {
               // delete last tag
               const newIds = ids.slice(0, -1);
               if (isMulti) {
                 onChange(newIds);
               } else {
                 onChange(null);
               }
            }
          }}
        />
      </div>
      
      <div className="absolute top-full left-0 mt-1 w-48 bg-white rounded-lg shadow-[0_4px_12px_rgba(0,0,0,0.15)] border border-gray-200 z-50 p-1 flex flex-col">
        <div className="max-h-48 overflow-y-auto">
          {filtered.length > 0 ? (
            filtered.map(opt => {
               const isSelected = ids.includes(opt.id);
               return (
                 <div 
                   key={opt.id} 
                   className="px-2 py-1.5 text-sm cursor-pointer hover:bg-gray-100 rounded flex items-center justify-between"
                   onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); toggleOption(opt.id); }}
                 >
                   <div className="flex items-center">
                     <div className={cn("w-2 h-2 rounded-full mr-2", opt.color.split(' ')[1].replace('text-', 'bg-'))} />
                     <span className="truncate">{opt.name}</span>
                   </div>
                   {isSelected && <Check className="w-3.5 h-3.5 text-blue-500" />}
                 </div>
               );
            })
          ) : query.trim() ? (
            <div 
               className="px-2 py-1.5 text-sm cursor-pointer hover:bg-blue-50 rounded flex items-center text-blue-600 font-medium"
               onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleCreateOption(); }}
            >
               <Plus className="w-4 h-4 mr-2" />
               {lang === 'en' ? `Add "${query}"` : `添加 "${query}"`}
            </div>
          ) : (
            <div className="px-2 py-1.5 text-sm text-gray-400">{lang === 'en' ? "No options" : "无匹配选项"}</div>
          )}
        </div>
      </div>
    </>
  );
}

function AttachmentCellEditor({ value, onChange, onClose, onPreview, globalAttachmentPropsMap }: { value: any, onChange: (v: any) => void, onClose: () => void, onPreview: (url: string, allUrls?: {url: string, annotations?: any[]}[], onUpdate?: (items: any[]) => void, preferredIndex?: number) => void, globalAttachmentPropsMap?: Map<string, any> }) {
  let fileItems: any[] = [];
  if (Array.isArray(value)) {
    fileItems = value.map((v: any) => {
       const base = typeof v === 'string' ? { url: v } : v;
       const { mappedUrl, ...cleanV } = base;
       const itemObj = cleanV.url ? cleanV : { url: cleanV.name || '', ...cleanV };
       const globalProps = !itemObj.layer && globalAttachmentPropsMap?.get(normalizeAttachmentKey(itemObj.url));
       return globalProps ? { ...itemObj, ...globalProps } : itemObj;
    });
  } else if (typeof value === 'string' && value.trim() !== '') {
    fileItems = value.split(',').map(s => {
       const url = s.trim();
       const globalProps = globalAttachmentPropsMap?.get(normalizeAttachmentKey(url));
       return globalProps ? { url, ...globalProps } : { url };
    });
  } else if (typeof value === 'object' && value !== null) {
    const base = typeof value === 'string' ? { url: value } : value;
    const { mappedUrl, ...cleanV } = base as any;
    const itemObj = cleanV.url ? cleanV : { url: cleanV.name || '', ...cleanV };
    const globalProps = !itemObj.layer && globalAttachmentPropsMap?.get(normalizeAttachmentKey(itemObj.url));
    fileItems = [globalProps ? { ...itemObj, ...globalProps } : itemObj];
  }

  const ref = useClickOutside(onClose);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [draggedImgIndex, setDraggedImgIndex] = useState<number | null>(null);
  const [dragOverImgIndex, setDragOverImgIndex] = useState<number | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files as FileList).filter(file => isSupportedAttachmentFile(file));
      const newItems = files.map((file: any) => {
        const pathStr = (window as any).electronAPI?.getPathForFile?.(file) || (window as any).electron?.getPathForFile?.(file) || file.path || file.name;
        getOrGenerateThumbnail(pathStr, file);
        if (!pathStr.startsWith('/') && !pathStr.match(/^[a-zA-Z]:[\\/]/) && !pathStr.startsWith('\\\\')) {
          fullImageBlobCache.set(pathStr, URL.createObjectURL(file));
        }
        return { url: pathStr, name: file.name, type: file.type || undefined, format: getMediaFileInfo(file.name, file.type).extension || undefined };
      });
      onChange([...fileItems, ...newItems]);
    }
  };

  const handleRemove = (index: number) => {
    const g=fileItems[index]?.layer?.group;
    if(g&&!confirm('移除此图片并解除该图层组？其余文件保留。'))return;
    const updated = fileItems.filter((_, idx) => idx !== index).map(v=>g&&v.layer?.group===g?stripLayer(v):v);
    onChange(updated.length > 0 ? updated : '');
  };

  const handleDrop = (e: React.DragEvent, targetIndex?: number) => {
    e.preventDefault();
    e.stopPropagation();

    // Prioritize internal drag and drop of attachment images 
    if (draggedImgIndex !== null) {
      if (targetIndex === undefined || draggedImgIndex === targetIndex) {
        setDraggedImgIndex(null);
        setDragOverImgIndex(null);
        return;
      }

      const newArr = [...fileItems];
      const [moved] = newArr.splice(draggedImgIndex, 1);
      newArr.splice(targetIndex, 0, moved);
      onChange(newArr);
      
      setDraggedImgIndex(null);
      setDragOverImgIndex(null);
      return;
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const files = Array.from(e.dataTransfer.files).filter((file: any) => isSupportedAttachmentFile(file));
      if (files.length > 0) {
        const newItems = files.map((file: any) => {
          // Add support for window.electronAPI.getPathForFile if exposed in preload
          const pathStr = (window as any).electronAPI?.getPathForFile?.(file) || (window as any).electron?.getPathForFile?.(file) || file.path || file.name;
          getOrGenerateThumbnail(pathStr, file);
          if (!pathStr.startsWith('/') && !pathStr.match(/^[a-zA-Z]:[\\/]/) && !pathStr.startsWith('\\\\')) {
            fullImageBlobCache.set(pathStr, URL.createObjectURL(file));
          }
          return { url: pathStr, name: file.name, type: file.type || undefined, format: getMediaFileInfo(file.name, file.type).extension || undefined };
        });
        onChange([...fileItems, ...newItems]);
        setDragOverImgIndex(null);
        return;
      }
    }
  };

  return (
    <div 
      ref={ref} 
      className="absolute top-0 left-0 min-w-[350px] bg-white rounded shadow-lg border border-gray-200 z-50 p-3 flex flex-col gap-2"
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onDrop={(e) => handleDrop(e)}
    >
      <div className="flex items-center justify-between mb-1">
        <label className="text-xs font-semibold text-gray-500">Attachments</label>
        {fileItems.some(isFirstNumbered)&&<button className="text-blue-600 text-xs" onClick={()=>{
          const next=recoverNamedGroups(fileItems);
          if(next.every((v:any,n:number)=>v===fileItems[n]))return alert('需同格成品 PNG 与从 [01] 连续编号的同名素材');
          onChange(next);onClose();
        }}>识别编号</button>}
        <CombineLayers items={fileItems} save={next=>{onChange(next);onClose()}}/>
        <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded text-gray-400">
           <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2 w-[340px]">
        {fileItems.map((item, index) => {
           if (isNetworkJobCellItem(item) || !item.url) {
             return (
               <div key={item.jobId || index} className="relative group/attachment w-[108px] h-[108px] border rounded bg-blue-50 flex flex-col items-center justify-center gap-2 text-blue-500" title={item.jobId ? 'Job ID: ' + item.jobId : '附件路径为空'}>
                 <Sparkles className="w-5 h-5" />
                 <span className="text-xs">{isNetworkJobCellItem(item) ? '生成任务待回填' : '空附件'}</span>
                 <button className="absolute top-1 right-1 p-1 rounded bg-white text-gray-500 hover:text-red-500 opacity-0 group-hover/attachment:opacity-100 focus-visible:opacity-100 transition-opacity" onClick={(e) => { e.stopPropagation(); handleRemove(index); }} title="移除占位符（不取消后台任务）"><Trash2 className="w-3.5 h-3.5" /></button>
               </div>
             );
           }
           let path = item.url;
           let fullUrl = fullImageBlobCache.get(path) || (path.startsWith('/') || path.match(/^[a-zA-Z]:[\\/]/) || path.startsWith('\\\\') ? `file://${path}` : path);
           
           const pendingCount = item.annotations?.filter((a: any) => a.status === 'pending').length || 0;
           const resolvedCount = item.annotations?.filter((a: any) => a.status === 'resolved').length || 0;
           const approvedCount = item.annotations?.filter((a: any) => a.status === 'approved').length || 0;

           return (
             <div 
               key={`${path}_${index}`} 
               className={cn(
                 "relative group/attachment cursor-grab active:cursor-grabbing w-[108px] h-[108px] border rounded bg-gray-50 flex items-center justify-center",
                 draggedImgIndex === index ? "opacity-30" : "",
                 dragOverImgIndex === index ? "ring-2 ring-blue-500" : "border-gray-200"
               )}
               draggable
               onDragStart={(e) => {
                 setDraggedImgIndex(index);
                 e.dataTransfer.effectAllowed = 'move';
               }}
               onDragOver={(e) => {
                 e.preventDefault();
                 if (dragOverImgIndex !== index) setDragOverImgIndex(index);
               }}
               onDragLeave={() => {
                 if (dragOverImgIndex === index) setDragOverImgIndex(null);
               }}
               onDrop={(e) => handleDrop(e, index)}
               onDragEnd={() => { setDraggedImgIndex(null); setDragOverImgIndex(null); }}
               onClick={() => {
                 if (isProfessionalMedia(path, item.type) && !isInlinePreviewableProfessionalMedia(path, item.type)) {
                   void openMediaInConfiguredApp(path);
                   return;
                 }
                 onPreview(fullUrl, fileItems.map(p => {
                   const mappedUrl = fullImageBlobCache.get(p.url) || (p.url.startsWith('/') || p.url.match(/^[a-zA-Z]:[\\/]/) || p.url.startsWith('\\\\') ? `file://${p.url}` : p.url);
                   return { ...p, mappedUrl };
                 }), (newItems) => onChange(newItems), index);
               }}
             >
               <ThumbnailImage path={path} fileIconVariant="large" className="w-full h-full object-cover cursor-pointer rounded" alt="attachment" />
                {(pendingCount > 0 || resolvedCount > 0 || approvedCount > 0) && (
                  <div className="absolute -top-1 -right-1 flex gap-0.5 z-20 pointer-events-none drop-shadow-md">
                     {pendingCount > 0 && <span className="bg-red-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                     {resolvedCount > 0 && <span className="bg-yellow-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                     {approvedCount > 0 && <span className="bg-green-500 rounded-full w-2 h-2 shadow-sm border border-white"></span>}
                  </div>
                )}
                {item.rating > 0 && (
                  <div className="absolute bottom-0 left-0 flex items-center gap-0.5 z-20 pointer-events-none bg-black/40 backdrop-blur-sm rounded-tr px-1 py-0.5">
                     <Star className="w-2.5 h-2.5 fill-yellow-400 text-yellow-400" />
                     <span className="text-[10px] text-white font-bold leading-none">{item.rating}</span>
                  </div>
                )}
               {item.cropData && (
                 <div className="absolute top-0.5 right-0.5 bg-black/40 backdrop-blur-sm text-white/90 rounded-[2px] p-[2px] text-[10px] flex items-center justify-center pointer-events-none">
                   {item.cropData.isOutpaint ? <Expand className="w-2.5 h-2.5" /> : <Crop className="w-2.5 h-2.5" />}
                 </div>
               )}
               {item.trimData && getTrimDurationLabel(item.trimData) && (
                 <div className="absolute bottom-1 right-1 z-20 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white/85 pointer-events-none backdrop-blur-sm">
                   ↻ {getTrimDurationLabel(item.trimData)}
                 </div>
               )}
               {(item.url.match(/\.(mp4|webm|mov)$/i)) && (
                   <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/20">
                      <Play className="w-10 h-10 text-white/90 drop-shadow-md fill-white/90" />
                   </div>
               )}
               <div 
                 className="absolute top-1 right-1 bg-black/60 text-white rounded p-1 opacity-0 group-hover/attachment:opacity-100 cursor-pointer flex items-center gap-1.5 transition-opacity"
               >
                 <button onClick={(e) => { e.stopPropagation(); void copyMediaToClipboardMagic(item); }} title="Copy">
                    <Copy className="w-3.5 h-3.5 hover:text-blue-300" />
                 </button>
                 <button onClick={(e) => { e.stopPropagation(); triggerDownload(path, path.split('/').pop()?.split('\\').pop() || 'download.png'); }} title="Download">
                    <Download className="w-3.5 h-3.5 hover:text-blue-300" />
                 </button>
                 <button onClick={(e) => { e.stopPropagation(); handleRemove(index); }} title="Delete">
                    <Trash2 className="w-3.5 h-3.5 text-red-400 hover:text-red-300" />
                 </button>
               </div>
             </div>
           );
        })}
        
        <div 
          className="w-[108px] h-[108px] border border-dashed border-gray-300 rounded flex items-center justify-center cursor-pointer hover:bg-gray-50 text-gray-400 hover:text-blue-500 transition-colors"
          onClick={() => fileInputRef.current?.click()}
        >
          <Plus className="w-8 h-8" />
        </div>
      </div>
      
      <input 
        type="file" 
        multiple 
        accept={MEDIA_FILE_ACCEPT}
        className="hidden" 
        ref={fileInputRef} 
        onChange={handleFileChange} 
      />
    </div>
  );
}
