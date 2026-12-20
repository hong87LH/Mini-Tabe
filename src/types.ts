export type FieldType = 'text' | 'number' | 'singleSelect' | 'multiSelect' | 'date' | 'checkbox' | 'person' | 'url' | 'attachment' | 'aiText' | 'formula' | 'aiImage' | 'rating' | 'aiVideo';

export interface SelectOption {
  id: string;
  name: string;
  color: string; // Tailwind color class or hex
}

export interface MediaTrimData {
  startMs: number;
  endMs: number;
  mode?: 'manual' | 'preset';
  presetDurationMs?: number;
}

export interface Attachment {
  layer?: { group: string; id: string; order: number; includeInComposite?: boolean };
  id: string;
  url: string;
  name: string;
  size?: number;
  type?: string;
  trimData?: MediaTrimData;
}

export interface Field {
  id: string;
  name: string;
  type: FieldType;
  color?: string;
  options?: SelectOption[];
  width?: number; // width in pixels
  hidden?: boolean;
  prompt?: string; // For aiText and formula
  refFields?: string[]; // For aiText, formula, aiImage
  aiTextConfig?: {
    modelTemplate?: string;
    sourceImageTemplate?: string;
    skillTemplate?: string; // Skill display name or a {Field} reference; empty keeps legacy Smart Text behavior
  };
  aiImageConfig?: {
    mode?: string;
    quality?: string;
    complexity?: string;
    outputFormat?: string;
    frameCount?: string;
    frameDurationMs?: string;
    thinkingLevel?: string;
    background?: string;
    webSearch?: string;
    count?: number;
    size?: string;
    folderPath?: string;
    resolution?: string;
    ratio?: string;
    filenameTemplate?: string;
    modelTemplate?: string;
    loraProfiles?: string[];
    sourceImageTemplate?: string;
    sourceImageFields?: string[]; // Legacy
    isRetouchMode?: boolean;
    saveToSourceFolder?: boolean;
    scaleToSource?: boolean;
  };
  aiVideoConfig?: {
    duration?: string;
    resolution?: string;
    ratio?: string;
    sound?: string;
    mode?: string;
    h3Mode?: string;
    enhancePrompt?: string;
    offPeak?: string;
    folderPath?: string;
    filenameTemplate?: string;
    modelTemplate?: string;
    sourceImageTemplate?: string;
    sourceVideoTemplate?: string;
    sourceAudioTemplate?: string;
  };
}

export interface BaseRecord {
  id: string;
  [fieldId: string]: any;
}

export interface GridData {
  fields: Field[];
  records: BaseRecord[];
  frozenColId?: string | null;
  cellLinks?: Record<string, string>;
  individualFrozenColIds?: string[];
}

export type FilterOperator = 'equals' | 'not_equals' | 'contains' | 'not_contains' | 'is_empty' | 'is_not_empty' | 'has_any';

export interface FilterRule {
  id: string;
  fieldId: string;
  operator: FilterOperator;
  value: any;
}

export interface FilterConfigData {
  rules: FilterRule[];
  isTempDisabled?: boolean;
}

