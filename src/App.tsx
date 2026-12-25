import {bindCreatedLayers,appendLayerVersion} from '../agent_api/table_action_api.js';
import {jobItems,versionItems} from '../agent_api/layer_model.js';
import {exportUnits,nameUnits,avoidGroupCollisions} from '../agent_api/layer_export.js';
import { normalizeAttachmentKey } from './lib/attachmentUtils';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { NetworkJobCenter } from './components/NetworkJobCenter';
import { initialGridData } from './initialData';
import { Grid, imageOutputConfig, refreshVisibleGridThumbnails } from './components/Grid';
import { RefreshCw } from 'lucide-react';
import { ApiSettings } from './components/ApiSettings';
import { FieldType, Attachment, GridData } from './types';
import { Search, Activity, UserCircle, Share2, Grid as GridIcon, Filter, ArrowDownUp, Eye, EyeOff, LayoutTemplate, Settings, Bell, MoreHorizontal, ChevronDown, Plus, Download, Upload, FileJson, X, AlignJustify, Trash2, Edit2, Undo2, Redo2, PanelLeftClose, PanelLeftOpen, Cpu, Sparkles, FolderOpen, Save, FileEdit, Copy, Image as ImageIcon, Video, User, FileText, Folder, CornerUpLeft } from 'lucide-react';
import Papa from 'papaparse';
import { Parser } from 'expr-eval';
import { getStringColor } from './lib/utils';
import { getHandle, setHandle } from './lib/idb';
import { resolveFieldValueForAI } from './components/Grid';
import { parseSelectText, selectValueToText } from './lib/selectFieldConversion.js';
import { executeTableActionRequest, getActionMetadata, getProjectFolders, preserveProjectFolders, appendProjectTables } from '../agent_api/table_action_api.js';
import { removeNetworkJobPlaceholders } from '../network_job_cleanup.js';
import { getFilterInsertDefaults, getGroupInsertDefaults, insertRecordsAtAnchor, matchesViewFilters } from './lib/filteredRowInsertion';
import { isSupportedAttachmentDescriptor } from './lib/mediaFileTypes';
import { applySmartCropMediaPatches } from './lib/smartCrop';

const computeFormulaValue = (field: any, record: any, fields: any[]) => {
  if (!field.prompt) return '';
  let formulaStr = field.prompt;
  
  const variableNames: string[] = [];
  const variableValues: any[] = [];
  const contextData: any = {};
  
  // Replace {Field Name} with safe variables
  if (field.refFields) {
    field.refFields.forEach((refId: string) => {
      const refField = fields.find((f: any) => f.id === refId);
      if (refField) {
        // for expr-eval fallback
        const rawVal = record[refId];
        let valToUse = rawVal;
        if (refField.type === 'singleSelect' || refField.type === 'multiSelect') {
          if (rawVal) {
            const valArray = Array.isArray(rawVal) ? rawVal : (typeof rawVal === 'string' ? rawVal.split(',').map(s=>s.trim()) : [rawVal]);
            const mapped = valArray.map(v => refField.options?.find((o:any) => o.id === v)?.name || v);
            valToUse = mapped.length === 1 && !Array.isArray(rawVal) && refField.type === 'singleSelect' ? mapped[0] : mapped.join(', ');
          }
        }
        
        const numVal = parseFloat(valToUse as string);
        contextData[refField.name] = !isNaN(numVal) ? numVal : valToUse || '';
        
        // for JS evaluation
        const varName = 'VAR_' + refId.replace(/[^a-zA-Z0-9]/g, '_');
        // Escape special regex chars in field name just in case
        const safeFieldName = refField.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        formulaStr = formulaStr.replace(new RegExp(`{${safeFieldName}}`, 'g'), varName);
        variableNames.push(varName);
        variableValues.push(valToUse === undefined || valToUse === null ? '' : valToUse);
      }
    });
  }

  // Handle Excel-like syntax starting with =
  let jsFormula = formulaStr;
  if (jsFormula.startsWith('=')) {
    jsFormula = jsFormula.substring(1).replace(/&/g, '+');
  }

  try {
    const fn = new Function(...variableNames, `return (${jsFormula});`);
    return fn(...variableValues);
  } catch (e) {
    // Fallback to expr-eval for legacy Math formulas
    try {
      let legacyStr = field.prompt;
      if (field.refFields) {
        field.refFields.forEach((refId: string) => {
          const refField = fields.find((f: any) => f.id === refId);
          if (refField) {
            const safeFieldName = refField.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            legacyStr = legacyStr.replace(new RegExp(`{${safeFieldName}}`, 'g'), refField.name);
          }
        });
      }
      return Parser.evaluate(legacyStr, contextData);
    } catch (err) {
      return '#ERROR';
    }
  }
};

const TABLE_ICONS = [
  'lucide:Image', 'lucide:Video', 'lucide:User', 'lucide:FileText', 'lucide:Folder',
  '💼','📅','📊','📁','📝','📌',
  '⭐','❤️','🔥','✨','💎','🎁',
  '💻','📱','🔋','🔌','⌨️','🌐',
  '📷','🖼️','🎨','🌅','📸','🌆',
  '🎬','🎥','📺','🎞️','▶️','📹',
  '📄','📚','📖','📋','🧾','📕',
  '📗','📘','📙','🖋️','📓', '😄',
  '1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣',
  '7️⃣','8️⃣','9️⃣','🔢', '⭕', '✅'
];

export function renderTableIconNode(icon: string | null | undefined, customClass: string = "w-4 h-4") {
  if (!icon) return null;
  if (icon === 'lucide:Image') return <ImageIcon className={customClass} />;
  if (icon === 'lucide:Video') return <Video className={customClass} />;
  if (icon === 'lucide:User') return <User className={customClass} />;
  if (icon === 'lucide:FileText') return <FileText className={customClass} />;
  if (icon === 'lucide:Folder') return <Folder className={customClass} />;
  return icon;
}

function TableNavItem({ 
  tbl, isActive, onClick, onRename, onDelete, onDuplicate, onIconChange,
  isDragged, isDragOverTop, isDragOverBottom, onDragStart, onDragOver, onDragLeave, onDrop, onDragEnd
}: { 
  key?: React.Key; tbl: any; isActive: boolean; onClick: () => void; onRename: (n: string) => void; onDelete: () => void; onDuplicate: () => void; onIconChange: (icon: string | null) => void;
  isDragged?: boolean; isDragOverTop?: boolean; isDragOverBottom?: boolean; onDragStart?: (e: React.DragEvent) => void; onDragOver?: (e: React.DragEvent) => void; onDragLeave?: () => void; onDrop?: (e: React.DragEvent) => void; onDragEnd?: () => void;
}) {
  const [isEditing, setIsEditing] = React.useState(false);
  const [name, setName] = React.useState(tbl.name);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [showIconMenu, setShowIconMenu] = React.useState(false);
  const iconMenuRef = React.useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = React.useState<{top: number, left: number} | null>(null);

  React.useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus(); inputRef.current.select();
    }
  }, [isEditing]);

  React.useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      // Portal drops it on document body, but handleClickOutside shouldn't close it if clicking the portal? 
      // The portal might be outside iconMenuRef. So we wait, if portal, e.target is outside iconMenuRef.
      // Easiest is to add a data attribute or class to identify the portal and skip.
      if (iconMenuRef.current && !iconMenuRef.current.contains(e.target as Node) && !(e.target as Element).closest('.icon-menu-portal')) {
        setShowIconMenu(false);
      }
    };
    if (showIconMenu) {
       document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showIconMenu]);

  const handleSave = () => {
    if (name.trim()) onRename(name.trim());
    else setName(tbl.name);
    setIsEditing(false);
  };

  const handleIconClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!showIconMenu && iconMenuRef.current) {
       const rect = iconMenuRef.current.getBoundingClientRect();
       setMenuPos({ top: rect.bottom + 4, left: rect.left });
    }
    setShowIconMenu(!showIconMenu);
  };

  return (
    <div 
      className={`group relative flex flex-1 items-center justify-between px-2 py-1.5 rounded-md cursor-pointer transition-[background-color,opacity] ${isActive ? 'bg-blue-100/80 text-blue-800 font-medium' : 'text-gray-600 hover:bg-gray-200/50 hover:text-gray-900'} ${isDragged ? 'opacity-40' : ''}`}
      style={isDragOverTop ? { boxShadow: 'inset 0 2px 0 0 #3b82f6' } : isDragOverBottom ? { boxShadow: 'inset 0 -2px 0 0 #3b82f6' } : {}}
      onClick={!isEditing ? onClick : undefined}
      onDoubleClick={() => setIsEditing(true)}
      draggable={!isEditing}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      data-table-nav-id={tbl.id}
      onDragEnd={onDragEnd}
    >
      <div className="flex items-center truncate min-w-0 flex-1">
        <div 
           className="relative mr-2 flex items-center justify-center shrink-0" 
           ref={iconMenuRef}
           onClick={handleIconClick}
           onMouseDown={(e) => e.stopPropagation()}
           onDoubleClick={(e) => e.stopPropagation()}
        >
           <div 
             className="w-5 h-5 flex items-center justify-center cursor-pointer hover:bg-white/50 rounded transition-colors"
             title="Change Icon"
           >
             {tbl.icon ? <span className={`text-sm leading-none flex items-center justify-center -mt-px ${isActive ? 'text-blue-600' : 'text-gray-500 group-hover:text-gray-600'}`}>{renderTableIconNode(tbl.icon)}</span> : <GridIcon className={`w-4 h-4 ${isActive ? 'text-blue-600' : 'text-gray-500 group-hover:text-gray-600'}`} />}
           </div>
           
           {showIconMenu && menuPos && (
             typeof document !== 'undefined' ? 
             createPortal(
               <div 
                 className="icon-menu-portal fixed bg-white border border-gray-200 rounded-lg shadow-xl p-2 z-[99999] grid grid-cols-6 gap-1 w-[200px]" 
                 style={{ top: menuPos.top, left: menuPos.left }}
                 onMouseDown={e => e.stopPropagation()}
                 onClick={e => e.stopPropagation()}
                 onDoubleClick={e => e.stopPropagation()}
               >
                  <button 
                    className={`w-7 h-7 flex items-center justify-center rounded hover:bg-blue-50 ${!tbl.icon ? 'bg-blue-100 text-blue-600' : 'text-gray-500'}`} 
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); onIconChange(null); setShowIconMenu(false); }}
                    title="Default"
                  >
                    <GridIcon className="w-4 h-4" />
                  </button>
                  {TABLE_ICONS.map(icon => (
                    <button 
                      key={icon}
                      className={`w-7 h-7 flex items-center justify-center rounded hover:bg-blue-50 text-sm ${tbl.icon === icon ? 'bg-blue-100 text-blue-600' : 'text-gray-500'}`}
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onIconChange(icon); setShowIconMenu(false); }}
                    >
                      {renderTableIconNode(icon, "w-4 h-4")}
                    </button>
                  ))}
               </div>,
               document.body
             ) : null
           )}
        </div>
        {isEditing ? (
          <input
            ref={inputRef} type="text"
            className="flex-1 bg-white border border-blue-400 rounded px-1 text-sm outline-none text-gray-900 min-w-0"
            value={name} onChange={(e) => setName(e.target.value)} onBlur={handleSave}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') { setName(tbl.name); setIsEditing(false); } }}
          />
        ) : (
          <span title={tbl.name} className="truncate text-sm select-none">{tbl.name}</span>
        )}
      </div>
      {!isEditing && (
        <div className="flex items-center space-x-0.5 w-0 overflow-hidden opacity-0 group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100 group-focus-within:w-auto group-focus-within:overflow-visible group-focus-within:opacity-100 shrink-0 group-hover:ml-1 group-focus-within:ml-1">
          <button onClick={(e) => { e.stopPropagation(); setIsEditing(true); }} className="p-0.5 text-gray-400 hover:text-blue-600 rounded" title="Rename"><Edit2 className="w-3.5 h-3.5" /></button>
          <button onClick={(e) => { e.stopPropagation(); onDuplicate(); }} className="p-0.5 text-gray-400 hover:text-green-600 rounded" title="Duplicate"><Copy className="w-3.5 h-3.5" /></button>
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }} className="p-0.5 text-gray-400 hover:text-red-600 rounded" title="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
        </div>
      )}
    </div>
  );
}

// --- New component for Global Filter Rule ---
const GlobalFilterRule = ({ rule, index, data, lang, updateRule, removeRule }: { key?: React.Key, rule: any, index: number, data: any, lang: string, updateRule: (idx: number, newRule: any) => void, removeRule: (idx: number) => void }) => {
  const [expandedHasAny, setExpandedHasAny] = useState(false);
  const [draftSelectedValues, setDraftSelectedValues] = useState<Set<string>>(new Set());

  const handleUpdate = (newSelected: Set<string>) => {
      setDraftSelectedValues(newSelected);
      updateRule(index, { ...rule, value: Array.from(newSelected) });
  };

  const { distinctValues, valueCounts, emptyCount } = useMemo(() => {
     if (rule.operator !== 'has_any' && !expandedHasAny) return { distinctValues: [], valueCounts: new Map<string, number>(), emptyCount: 0 };
     const field = data.fields.find((f: any) => f.id === rule.fieldId);
     if (!field) return { distinctValues: [], valueCounts: new Map<string, number>(), emptyCount: 0 };
     const vals = new Set<string>();
     const counts = new Map<string, number>();
     let emptyCt = 0;
     data.records.forEach((r: any) => {
        let aiVal = resolveFieldValueForAI(r[field.id], field, r, data.fields);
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
  }, [rule.fieldId, rule.operator, expandedHasAny, data.fields, data.records]);

  const selectedValues = new Set<string>(Array.isArray(rule.value) ? rule.value : []);

  useEffect(() => {
     if (expandedHasAny) setDraftSelectedValues(selectedValues);
  }, [expandedHasAny]);

  return (
    <div className="flex flex-col gap-1.5 p-2 bg-gray-50/50 rounded border border-gray-100">
       <div className="flex items-center gap-2">
         <select 
           className="w-[110px] shrink-0 text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
           value={rule.fieldId}
           onChange={(e) => {
             updateRule(index, { ...rule, fieldId: e.target.value, value: '' });
           }}
         >
           {data.fields.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
         </select>
         <select 
           className="w-[90px] shrink-0 text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
           value={rule.operator}
           onChange={(e) => {
              const op = e.target.value;
              let newVal = rule.value;
              if (op === 'is_not_empty' || op === 'is_empty') {
                  newVal = '';
              } else if (op === 'has_any') {
                  newVal = typeof rule.value === 'string' && rule.value ? [rule.value] : [];
                  setExpandedHasAny(true);
              } else if (rule.operator === 'has_any') {
                  newVal = Array.isArray(rule.value) ? rule.value.join(',') : '';
              }
              updateRule(index, { ...rule, operator: op, value: newVal });
           }}
         >
           <option value="equals">{lang === 'en' ? 'Equals' : '等于'}</option>
           <option value="not_equals">{lang === 'en' ? 'Not equals' : '不等于'}</option>
           <option value="contains">{lang === 'en' ? 'Contains' : '包含'}</option>
           <option value="not_contains">{lang === 'en' ? 'Does not contain' : '不包含'}</option>
           <option value="is_empty">{lang === 'en' ? 'Is empty' : '为空'}</option>
           <option value="is_not_empty">{lang === 'en' ? 'Is not empty' : '不为空'}</option>
           <option value="has_any">{lang === 'en' ? 'Specified value' : '指定值'}</option>
         </select>
         {rule.operator !== 'is_empty' && rule.operator !== 'is_not_empty' && rule.operator !== 'has_any' && (
           <input
             className="flex-1 min-w-[50px] text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500"
             placeholder={lang === 'en' ? "Value..." : "输入值..."}
             value={typeof rule.value === 'string' ? rule.value : (Array.isArray(rule.value) ? rule.value.join(',') : '')}
             onChange={(e) => {
               updateRule(index, { ...rule, value: e.target.value });
             }}
           />
         )}
         {rule.operator === 'has_any' && (
           <div className="flex-1 relative">
               <div 
                   className="h-[30px] px-2 flex items-center text-sm bg-white border border-gray-300 rounded cursor-pointer" 
                   onClick={() => setExpandedHasAny(!expandedHasAny)}
               >
                  <span className="truncate text-gray-700">
                      {selectedValues.size === 0 ? (lang === 'en' ? 'Select values...' : '选择值...') : `${selectedValues.size} ${lang === 'en' ? 'selected' : '项已选'}`}
                  </span>
               </div>
               
               {expandedHasAny && (
                  <div className="absolute top-full left-0 mt-1 w-64 bg-white border border-gray-200 rounded overflow-hidden shadow-xl z-50 flex flex-col max-h-[300px]">
                     <div className="fixed inset-0 z-40" onClick={() => {
                        setExpandedHasAny(false);
                     }}></div>
                     <div className="relative z-50 flex flex-col h-full max-h-[300px]">
                         <div className="px-2 flex gap-2 border-b border-gray-100 py-1.5 bg-gray-50 flex-wrap shrink-0">
                            <button className="text-xs text-blue-600 hover:text-blue-800" onClick={() => {
                                 const newSelected = new Set<string>(distinctValues);
                                 if (emptyCount > 0) newSelected.add('__EMPTY__');
                                 handleUpdate(newSelected);
                            }}>{lang === 'en' ? 'Select All' : '全选'}</button>
                            <button className="text-xs text-blue-600 hover:text-blue-800" onClick={() => {
                                 const newSelected = new Set<string>();
                                 if (!draftSelectedValues.has('__EMPTY__') && emptyCount > 0) newSelected.add('__EMPTY__');
                                 distinctValues.forEach(v => {
                                     if (!draftSelectedValues.has(v)) newSelected.add(v);
                                 });
                                 handleUpdate(newSelected);
                            }}>{lang === 'en' ? 'Invert' : '反选'}</button>
                            <button className="text-xs text-gray-500 hover:text-gray-700 ml-auto" onClick={() => {
                                handleUpdate(new Set<string>());
                            }}>
                                 {lang === 'en' ? 'Clear' : '清空'}
                            </button>
                         </div>
                         <div className="overflow-y-auto px-2 py-1 flex-1">
                             {emptyCount > 0 && (
                                 <label className="flex items-center space-x-2 py-1 hover:bg-gray-50 rounded cursor-pointer">
                                     <input type="checkbox" className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" checked={draftSelectedValues.has('__EMPTY__')} onChange={(e) => {
                                         const newSelected = new Set<string>(draftSelectedValues);
                                         if (e.target.checked) newSelected.add('__EMPTY__'); else newSelected.delete('__EMPTY__');
                                         handleUpdate(newSelected);
                                     }} />
                                     <span className="text-sm text-gray-700 truncate flex-1">{lang === 'en' ? 'Blank' : '空白'} <span className="text-gray-400">({emptyCount})</span></span>
                                 </label>
                             )}
                             {distinctValues.map(v => (
                                 <label key={v} className="flex items-center space-x-2 py-1 hover:bg-gray-50 rounded cursor-pointer">
                                     <input type="checkbox" className="rounded border-gray-300 text-blue-600 focus:ring-blue-500" checked={draftSelectedValues.has(v)} onChange={(e) => {
                                         const newSelected = new Set<string>(draftSelectedValues);
                                         if (e.target.checked) newSelected.add(v); else newSelected.delete(v);
                                         handleUpdate(newSelected);
                                     }} />
                                     <span className="text-sm text-gray-700 truncate flex-1">{v} <span className="text-gray-400">({valueCounts.get(v)})</span></span>
                                 </label>
                             ))}
                             {distinctValues.length === 0 && emptyCount === 0 && <div className="text-sm text-gray-400 py-1">{lang === 'en' ? 'No values' : '无数据'}</div>}
                         </div>
                         <div className="px-3 py-2 border-t border-gray-100 bg-white flex justify-end gap-2 shrink-0">
                            <button className="px-3 py-1.5 text-sm rounded bg-blue-600 text-white hover:bg-blue-700" onClick={() => {
                                setExpandedHasAny(false);
                            }}>
                               {lang === 'en' ? 'Done' : '完成'}
                            </button>
                         </div>
                     </div>
                  </div>
               )}
           </div>
         )}
         <button className="p-1 hover:bg-gray-200 rounded text-gray-400 hover:text-red-500 shrink-0 ml-auto z-10" onClick={() => removeRule(index)}>
           <Trash2 className="w-4 h-4"/>
         </button>
       </div>
    </div>
  );
};

function withDefaultComfyUIProvider(settings: any) {
  const source = { ...(settings && typeof settings === 'object' ? settings : {}) };
  const imageProviders = Array.isArray(source.image) ? source.image.filter(Boolean) : source.image ? [source.image] : [];
  const qwenModels = ['qwen-image-2.1-local', 'qwen-image-2.1-transparent-local', 'qwen-image-2.1-face-local'];
  const hiddenQwenAliases = ['qwen-image-2.1-consistency-local'];
  const qwenIndex = imageProviders.findIndex((provider: any) => provider.id === 'comfyui-qwen-image21-local' ||
    (provider.provider === 'comfyui' && [provider.modelName, provider.modelAliases].filter(Boolean).join(',').split(',').some((model: string) =>
      ['qwen-image-2.1', ...qwenModels, ...hiddenQwenAliases].includes(model.trim().toLowerCase()))));
  if (qwenIndex >= 0) {
    source.image = imageProviders.map((provider: any, index: number) => {
      if (index !== qwenIndex) return provider;
      const visibleModels = String(provider.modelName || '').split(',')
        .map((model: string) => model.trim()).filter(Boolean)
        .filter((model: string) => !hiddenQwenAliases.includes(model.toLowerCase()));
      const existingAliases = String(provider.modelAliases || '').split(',').map((model: string) => model.trim()).filter(Boolean);
      return {
        ...provider,
        modelName: Array.from(new Set([...visibleModels, ...qwenModels])).join(', '),
        modelAliases: Array.from(new Set([...existingAliases, ...hiddenQwenAliases])).join(', ')
      };
    });
  } else {
    source.image = [...imageProviders, {
      id: 'comfyui-qwen-image21-local', name: 'ComfyUI 本地 Qwen Image 2.1', provider: 'comfyui',
      endpoint: 'http://127.0.0.1:8188', key: '', enabled: true,
      modelName: qwenModels.join(', '),
      modelAliases: hiddenQwenAliases.join(', ')
    }];
  }
  const existingVideoProviders = Array.isArray(source.video)
    ? source.video.filter(Boolean)
    : source.video
      ? [source.video]
      : [];
  const requiredLocalModels = ['minimax-h3-local', 'minimax-h3-Ref-local'];
  const compatibleLocalAliases = [
    'h3-fl', 'h3-ref', 'minimax-h3-first-last-local', 'minimax-h3-reference-local'
  ];
  const comfyIndex = existingVideoProviders.findIndex((provider: any) =>
    provider?.provider === 'comfyui' ||
    String(provider?.modelName || '').split(',').map((value: string) => value.trim()).includes('minimax-h3-local')
  );
  if (comfyIndex >= 0) {
    const upgradedProviders = [...existingVideoProviders];
    const current = upgradedProviders[comfyIndex];
    const currentModels = String(current?.modelName || '').split(',').map((value: string) => value.trim()).filter(Boolean)
      .filter((model: string) => model.toLowerCase() !== 'minimax-h3');
    upgradedProviders[comfyIndex] = {
      ...current,
      name: current?.name || 'ComfyUI 本地 MiniMax H3 路由',
      modelName: requiredLocalModels.join(', '),
      modelAliases: Array.from(new Set([...compatibleLocalAliases, ...currentModels])).join(', ')
    };
    return { ...source, video: upgradedProviders };
  }
  return {
    ...source,
    video: [
      ...existingVideoProviders,
      {
        id: 'comfyui-minimax-h3-local',
        name: 'ComfyUI 本地 MiniMax H3 路由',
        provider: 'comfyui',
        endpoint: 'http://127.0.0.1:8188',
        key: '',
        modelName: requiredLocalModels.join(', '),
        modelAliases: compatibleLocalAliases.join(', '),
        enabled: true
      }
    ]
  };
}

export default function App() {
  const [tables, setTablesInternal] = useState<any[]>(() => {
     try {
         const cached = localStorage.getItem('bitable_project_cache');
         if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
         }
     } catch (e) {}
     return [{ id: 'table_1', name: 'Master Table', data: initialGridData, viewStates: {} }];
  });
  const workspaceRevisionRef = useRef(0);
  const lastSavedRevisionRef = useRef(0);
  const pendingWorkspaceRevisionRef = useRef<number | null>(null);
  const lastObservedTablesRef = useRef(tables);
  const tableActionIdempotencyRef = useRef<Map<string, any>>(new Map());
  const tableActionInFlightRef = useRef<Map<string, { fingerprint: string; promise: Promise<any>; resolve: (response: any) => void }>>(new Map());
  const tableActionUndoRef = useRef<Map<string, any>>(new Map());
  const tableActionUndoOrderRef = useRef<string[]>([]);
  const tableActionHistoryRevisionRef = useRef(0);

  useEffect(() => {
     if (lastObservedTablesRef.current === tables) return;
     lastObservedTablesRef.current = tables;
     if (pendingWorkspaceRevisionRef.current !== null) {
        workspaceRevisionRef.current = pendingWorkspaceRevisionRef.current;
        pendingWorkspaceRevisionRef.current = null;
     } else {
        workspaceRevisionRef.current += 1;
     }
  }, [tables]);

  useEffect(() => {
     // 在本地启动 ele 时缓冲一下，等待 index.html 中的开屏动画播放完毕再移除
     const timer = setTimeout(() => {
        if (typeof window !== 'undefined' && (window as any).removeInitialSplash) {
           (window as any).removeInitialSplash();
        }
     }, 3800); // 等待 3.8s 确保 3.6s 的 CSS 动画播放完整
     return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
     try {
       localStorage.setItem('bitable_project_cache', JSON.stringify(tables));
     } catch (e) {
       console.warn("Could not save to localStorage, possibly due to quota exceeded limit from large images.", e);
     }
  }, [tables]);

  useEffect(() => {
     getHandle('activeProjectFileHandle').then((handle) => {
         if (handle) {
             (window as any).activeProjectFileHandle = handle;
         }
     }).catch(e => console.error("Could not load file handle:", e));
     
     getHandle('recent_projects').then((handles) => {
         if (handles && Array.isArray(handles)) {
             setRecentProjects(handles);
         }
     }).catch(e => console.error("Could not load recent projects:", e));
  }, []);

  const [projectName, setProjectName] = useState(() => {
     return localStorage.getItem('bitable_project_name') || 'Untitled Project';
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2000);
  };

  useEffect(() => {
     try {
       localStorage.setItem('bitable_project_name', projectName);
     } catch(e) {}
  }, [projectName]);

  const saveProjectToDisk = async (saveAs = false) => {
      try {
         const json = JSON.stringify(tables, null, 2);
         if ((window as any).showSaveFilePicker) {
             let fileHandle = (window as any).activeProjectFileHandle;
             if (!fileHandle || saveAs) {
                 fileHandle = await (window as any).showSaveFilePicker({
                     suggestedName: projectName + '.aistudio.json',
                     types: [{
                         description: 'AI Studio Project',
                         accept: {'application/json': ['.aistudio.json', '.json']}
                     }]
                 });
                 (window as any).activeProjectFileHandle = fileHandle;
                 setHandle('activeProjectFileHandle', fileHandle).catch((err) => console.error(err));
                 const savedFile = await fileHandle.getFile();
                 const pathStr = (window as any).electronAPI?.getPathForFile?.(savedFile) || (window as any).electron?.getPathForFile?.(savedFile) || savedFile.path || fileHandle.name;
                 const newName = fileHandle.name.replace(/\.aistudio\.json$/i, "").replace(/\.json$/i, "");
                 setProjectName(newName);
                 addRecentProject(newName, fileHandle, pathStr);
             } else {
                 // Verify permissions before writing
                 if (typeof fileHandle.queryPermission === 'function') {
                     const permission = await fileHandle.queryPermission({ mode: 'readwrite' });
                     if (permission !== 'granted') {
                         const newPermission = await fileHandle.requestPermission({ mode: 'readwrite' });
                         if (newPermission !== 'granted') {
                             throw new Error('Permission to write file denied by user.');
                         }
                     }
                 }
             }
             const writable = await fileHandle.createWritable();
             await writable.write(json);
             await writable.close();
         } else if ((window as any).electronAPI?.downloadFile) {
             const base64Str = btoa(unescape(encodeURIComponent(json)));
             await (window as any).electronAPI.downloadFile({ url: `data:application/json;base64,${base64Str}`, filename: projectName + '.aistudio.json' });
         } else {
             const blob = new Blob([json], { type: 'application/json' });
             const url = URL.createObjectURL(blob);
             const a = document.createElement('a');
             a.href = url;
             a.download = projectName + '.aistudio.json';
             a.click();
             URL.revokeObjectURL(url);
         }
         lastSavedRevisionRef.current = workspaceRevisionRef.current;
         showToast(lang === 'en' ? 'Project saved successfully' : '保存成功');
      } catch (err: any) {
         if (err.name !== 'AbortError') alert("Failed to save project: " + err.message);
      }
  };

  const [showNewProjectConfirm, setShowNewProjectConfirm] = useState(false);

  const handleNewProject = () => {
     setShowNewProjectConfirm(true);
  };

  const confirmNewProject = () => {
     setTablesInternal([{ id: 'table_1', name: 'Master Table', data: initialGridData }]);
     setActiveTableIdState('table_1');
     activeTableIdRef.current = 'table_1';
     setProjectName('Untitled Project');
     setPastStates([]);
     setFutureStates([]);
     setShowNewProjectConfirm(false);
  };

  const executeFileInputFallback = () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.aistudio.json,.json';
      input.onchange = (e) => {
         const file = (e.target as HTMLInputElement).files?.[0];
         if (!file) return;
         const reader = new FileReader();
         reader.onload = (ev) => {
            try {
                const parsed = JSON.parse(ev.target?.result as string);
                if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id && parsed[0].data) {
                    setTablesInternal(parsed);
                    setActiveTableId(parsed[0].id);
                    setProjectName(file.name.replace(/\.aistudio\.json$/i, "").replace(/\.json$/i, ""));
                    setPastStates([]);
                    setFutureStates([]);
                } else {
                    alert("Invalid project file.");
                }
            } catch (e) { alert("Invalid JSON file"); }
         };
         reader.readAsText(file);
      };
      input.click();
  };

  const addRecentProject = (name: string, handle: any, pathStr?: string) => {
      setRecentProjects(prev => {
          const filtered = prev.filter(p => typeof p.name === 'string' && p.name !== name);
          const newRecent = [{ name, handle, path: pathStr }, ...filtered].slice(0, 10);
          setHandle('recent_projects', newRecent).catch(e => console.error(e));
          return newRecent;
      });
  };

  const handleOpenRecentProject = async (p: {name: string, handle: any, path?: string}) => {
       try {
           const fileHandle = p.handle;
           if (typeof fileHandle.queryPermission === 'function') {
               if (await fileHandle.queryPermission({ mode: 'read' }) !== 'granted') {
                   const perm = await fileHandle.requestPermission({ mode: 'read' });
                   if (perm !== 'granted') {
                       throw new Error("Permission denied");
                   }
               }
           }
           const file = await fileHandle.getFile();
           const text = await file.text();
           const parsed = JSON.parse(text);
           if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id && parsed[0].data) {
               setTablesInternal(parsed);
               setActiveTableId(parsed[0].id);
               setProjectName(p.name);
               setPastStates([]);
               setFutureStates([]);
               (window as any).activeProjectFileHandle = fileHandle;
               setHandle('activeProjectFileHandle', fileHandle).catch((e: any) => console.error(e));
               setShowRecentMenu(false);
               const pathStr = (window as any).electronAPI?.getPathForFile?.(file) || (window as any).electron?.getPathForFile?.(file) || file.path || fileHandle.name;
               addRecentProject(p.name, fileHandle, pathStr);
           } else {
               alert("Invalid project file.");
           }
       } catch (e: any) {
           alert("Error opening file: " + e.message);
       }
   };

  const handleOpenProject = async () => {
     let fileHandle;
     try {
        if ((window as any).showOpenFilePicker) {
            const handles = await (window as any).showOpenFilePicker({
                types: [{
                    description: 'AI Studio Project',
                    accept: {'application/json': ['.aistudio.json', '.json']}
                }],
                multiple: false
            });
            fileHandle = handles[0];
        }
     } catch (err: any) {
         if (err.name === 'AbortError') return;
     }

     if (fileHandle) {
         try {
             const file = await fileHandle.getFile();
             const text = await file.text();
             const parsed = JSON.parse(text);
             if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id && parsed[0].data) {
                 setTablesInternal(parsed);
                 setActiveTableId(parsed[0].id);
                 const newName = file.name.replace(/\.aistudio\.json$/i, "").replace(/\.json$/i, "");
                 setProjectName(newName);
                 const pathStr = (window as any).electronAPI?.getPathForFile?.(file) || (window as any).electron?.getPathForFile?.(file) || file.path || fileHandle.name;
                 addRecentProject(newName, fileHandle, pathStr);
                 setPastStates([]);
                 setFutureStates([]);
                 (window as any).activeProjectFileHandle = fileHandle;
                 setHandle('activeProjectFileHandle', fileHandle).catch((e: any) => console.error(e));
             } else {
                 alert("Invalid project file.");
             }
         } catch (e: any) {
             alert("Error reading file: " + e.message);
         }
     } else {
         executeFileInputFallback();
     }
  };

  const [pastStates, setPastStates] = useState<{ id: string, name: string, data: GridData }[][]>([]);
  const [futureStates, setFutureStates] = useState<{ id: string, name: string, data: GridData }[][]>([]);

  const undo = () => {
    setPastStates(h => {
        if (h.length === 0) return h;
        const prev = h[h.length - 1];
        setFutureStates(f => [tables, ...f]);
        setTablesInternal(prev);
        if (!prev.find(t => t.id === activeTableIdRef.current)) {
            setActiveTableIdState(prev[0].id);
            activeTableIdRef.current = prev[0].id;
        }
        return h.slice(0, h.length - 1);
    });
  };

  const redo = () => {
    setFutureStates(f => {
        if (f.length === 0) return f;
        const next = f[0];
        setPastStates(h => [...h, tables]);
        setTablesInternal(next);
        if (!next.find(t => t.id === activeTableIdRef.current)) {
            setActiveTableIdState(next[0].id);
            activeTableIdRef.current = next[0].id;
        }
        return f.slice(1);
    });
  };

  useEffect(() => {
     const handleKeyDown = (e: KeyboardEvent) => {
         const isNativeEditableTarget = (target: EventTarget | null) => {
             if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
             if (target instanceof HTMLElement) {
                 if (target.isContentEditable) return true;
                 if (target.closest('[contenteditable="true"]')) return true;
             }
             return false;
         };
         // Ctrl+S / Cmd+S
         if ((e.ctrlKey || e.metaKey) && e.key === 's') {
             e.preventDefault();
             saveProjectToDisk();
         }
         // Undo / Redo
         if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
             if (isNativeEditableTarget(e.target)) return;
             e.preventDefault();
             if (e.shiftKey) {
                 redo();
             } else {
                 undo();
             }
         } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
             if (isNativeEditableTarget(e.target)) return;
             e.preventDefault();
             redo();
         }
     };
     window.addEventListener('keydown', handleKeyDown);
     return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tables, pastStates, futureStates, projectName]);

  const setTables = (update: any) => {
     setTablesInternal(prev => {
        const next = typeof update === 'function' ? update(prev) : update;
        const result = next === prev || Array.isArray(next[0]?.projectFolders) ? next : preserveProjectFolders(next, prev);
        if (result !== prev) {
           setPastStates(h => {
              const last = h.length > 0 ? h[h.length - 1] : null;
              if (last === prev) return h;
              return [...h.slice(-19), prev];
           });
           setFutureStates([]);
        }
        return result;
     });
  };

  const activeTableIdRef = React.useRef('table_1');
  const [activeTableIdState, setActiveTableIdState] = useState('table_1');
  const activeTableId = activeTableIdState;
  
  const setActiveTableId = (id: string) => {
     activeTableIdRef.current = id;
     setActiveTableIdState(id);
  };

  const [sidebarProjectId, setSidebarProjectId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [showTableMenu, setShowTableMenu] = useState(false);
  const [headerRename, setHeaderRename] = useState<{ id: string; name: string } | null>(null);
  const [showLoadMenu, setShowLoadMenu] = useState(false);
  const [showSaveMenu, setShowSaveMenu] = useState(false);
  const [showJobCenter, setShowJobCenter] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showRecentMenu, setShowRecentMenu] = useState(false);
  const [recentProjects, setRecentProjects] = useState<{name: string, handle: any, path?: string}[]>([]);
  const [projectDraft, setProjectDraft] = useState<{ id?: string; name: string; tableId?: string } | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const [tableProjectMenu, setTableProjectMenu] = useState<{ tableId: string; x: number; y: number } | null>(null);
  const dragSourceRef = useRef<{ type: 'table' | 'project'; id: string } | null>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(new Set());
  const [hoverProjectMenu, setHoverProjectMenu] = useState<{ id: string; top: number; left: number } | null>(null);
  const projectFolders: any[] = getProjectFolders(tables);
  const rootTables = tables.filter(table => !projectFolders.some(folder => folder.id === table.projectId));
  const sidebarProject = projectFolders.find(folder => folder.id === sidebarProjectId);
  const compactTables = sidebarProject ? tables.filter(table => table.projectId === sidebarProject.id) : rootTables;
  useEffect(() => {
    const active = tables.find(table => table.id === activeTableId);
    setSidebarProjectId(getProjectFolders(tables).some(folder => folder.id === active?.projectId) ? active.projectId : null);
  }, [activeTableId, tables.find(table => table.id === activeTableId)?.projectId]);
  const runDirectoryAction = (action: string, params: any) => {
    const result = executeTableActionRequest({ version: '0.1', action, params, confirmed: true }, { tables, activeTableId, projectName, workspaceRevision: workspaceRevisionRef.current });
    if (!result.response.ok) { alert(result.response.error?.message || 'Directory operation failed'); return; }
    if (result.nextWorkspace) setTables(result.nextWorkspace.tables);
  };
  const addProjectFolder = () => setProjectDraft({ name: '' });
  const saveProjectFolder = () => {
    if (!projectDraft?.name.trim()) return;
    const result = executeTableActionRequest({ version: '0.1', action: projectDraft.id ? 'project.rename' : 'project.create', params: { ...(projectDraft.id ? { projectId: projectDraft.id } : {}), name: projectDraft.name.trim() }, confirmed: true }, { tables, activeTableId, projectName });
    if (!result.response.ok) { alert(result.response.error?.message); return; }
    if (result.nextWorkspace) {
      let next = result.nextWorkspace;
      if (projectDraft.tableId) {
        const moved = executeTableActionRequest({ version: '0.1', action: 'table.move_to_project', params: { tableId: projectDraft.tableId, projectId: result.response.data.projectId }, confirmed: true }, next);
        if (!moved.response.ok) { alert(moved.response.error?.message); return; }
        next = moved.nextWorkspace || next;
      }
      setTables(next.tables);
    }
    setProjectDraft(null);
  };
  useEffect(() => { if (!showTableMenu) setHoverProjectMenu(null); }, [showTableMenu]);
  const [draggedTableId, setDraggedTableId] = useState<string | null>(null);
  const [dragOverTableId, setDragOverTableId] = useState<string | null>(null);
  const [dragOverTablePosition, setDragOverTablePosition] = useState<'top' | 'bottom' | null>(null);

  const handleDuplicateTable = (id: string) => {
    setTables((prev: any[]) => {
      const idx = prev.findIndex(t => t.id === id);
      if (idx === -1) return prev;
      const target = prev[idx];
      const newId = `table_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const newData = JSON.parse(JSON.stringify(target.data));
      const { projectFolders: ignoredFolders, ...tableCopy } = target;
      const newTable = { ...tableCopy, id: newId, name: `${target.name} Copy`, data: newData };
      const res = [...prev];
      res.splice(idx + 1, 0, newTable);
      return res;
    });
  };

  const handleIconChange = (id: string, icon: string | null) => {
    setTables((prev: any[]) => prev.map(t => t.id === id ? { ...t, icon } : t));
  };

  const activeTableIndex = tables.findIndex(t => t.id === activeTableId);
  const data = tables[activeTableIndex]?.data || initialGridData;
  const activeTableName = tables[activeTableIndex]?.name || 'Master Table';

  const activeTable = tables[activeTableIndex] || {};
  const activeProject = projectFolders.find(folder => folder.id === activeTable.projectId);
  const activeViewMode = activeTable.activeViewMode || 'grid';
  const setActiveViewMode = (mode: 'grid'|'gallery') => {
      setTables((prev: any[]) => prev.map(t => t.id === activeTableId ? { ...t, activeViewMode: mode } : t));
  };

  const viewStates = activeTable.viewStates || {};
  const currentViewState = viewStates[activeViewMode] || {};

  const sortConfig = currentViewState.sortConfig || null;
  const rawFilterConfig = currentViewState.filterConfig;
  let filterConfig: any[] = [];
  if (Array.isArray(rawFilterConfig)) {
      filterConfig = rawFilterConfig;
  } else if (typeof rawFilterConfig === 'object' && rawFilterConfig !== null) {
      filterConfig = Object.entries(rawFilterConfig).map(([k, v]) => ({
          id: Math.random().toString(36).substr(2, 9),
          fieldId: k,
          operator: 'contains',
          value: v
      }));
  }
  const isFilterTempDisabled = currentViewState.isFilterTempDisabled || false;
  const groupConfig = currentViewState.groupConfig || [];
  const isGroupTempDisabled = currentViewState.isGroupTempDisabled || false;
  const foldedGroups = currentViewState.foldedGroups || [];
  const rowHeight = currentViewState.rowHeight || 'medium';
  const gallerySettings = currentViewState.gallerySettings || null;
  const insertViewKey = JSON.stringify([activeTableId, activeViewMode, isFilterTempDisabled, filterConfig.map(({ fieldId, operator, value }) => ({ fieldId, operator, value }))]);
  const [insertSession, setInsertSession] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const insertedIds = new Set(insertSession.key === insertViewKey ? insertSession.ids : []);
  useEffect(() => {
    setInsertSession({ key: insertViewKey, ids: [] });
  }, [insertViewKey]);

  const updateViewState = (updates: any) => {
     setTables((prev: any[]) => prev.map(t => {
        if (t.id === activeTableId) {
            const vStates = { ...(t.viewStates || {}) };
            vStates[activeViewMode] = { ...(vStates[activeViewMode] || {}), ...updates };
            return { ...t, viewStates: vStates };
        }
        return t;
     }));
  }

  const setSortConfig = (conf: any) => updateViewState({ sortConfig: conf });
  const setFilterConfig = (conf: any) => {
     if (typeof conf === 'function') {
         updateViewState({ filterConfig: conf(filterConfig), isFilterTempDisabled: false });
     } else {
         updateViewState({ filterConfig: conf, isFilterTempDisabled: false });
     }
  };
  const setIsFilterTempDisabled = (disabled: boolean) => updateViewState({ isFilterTempDisabled: disabled });
  const setGroupConfig = (conf: any) => updateViewState({ groupConfig: conf });
  const setIsGroupTempDisabled = (disabled: boolean) => updateViewState({ isGroupTempDisabled: disabled });
  const setFoldedGroups = (conf: any) => updateViewState({ foldedGroups: conf });
  const setRowHeight = (h: any) => updateViewState({ rowHeight: h });
  const setGallerySettings = (s: any) => updateViewState({ gallerySettings: s });

  const [showGlobalFilterMenu, setShowGlobalFilterMenu] = useState(false);
  const [showHideFieldsMenu, setShowHideFieldsMenu] = useState(false);
  const [showGlobalSortMenu, setShowGlobalSortMenu] = useState(false);
  const [showGroupMenu, setShowGroupMenu] = useState(false);
  
  const [showSearch, setShowSearch] = useState(false);
  const thumbnailViewportRef = useRef<HTMLDivElement>(null);
  const thumbnailRefreshBusy = useRef(false);
  const [refreshingThumbnails, setRefreshingThumbnails] = useState(false);
  const refreshTableThumbnails = async () => {
    if (!thumbnailViewportRef.current || thumbnailRefreshBusy.current) return;
    thumbnailRefreshBusy.current = true;
    setRefreshingThumbnails(true);
    try {
      await refreshVisibleGridThumbnails(thumbnailViewportRef.current);
    } catch {
      // Keep the current thumbnails when the system thumbnail service is unavailable.
    } finally {
      thumbnailRefreshBusy.current = false;
      setRefreshingThumbnails(false);
    }
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<{ recordIndex: number, fieldIndex: number, recordId: string, fieldId: string }[]>([]);
  const [currentSearchIndex, setCurrentSearchIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  type JobLocateRequest = {
    requestId: number;
    tableId: string;
    recordId: string;
    fieldId: string;
  };
  const [jobLocateRequest, setJobLocateRequest] = useState<JobLocateRequest | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        setShowSearch(true);
        setTimeout(() => searchInputRef.current?.focus(), 100);
      } else if (e.key === 'Escape' && showSearch) {
        setShowSearch(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showSearch]);

  useEffect(() => {
    if (!searchQuery || !showSearch) {
      setSearchMatches([]);
      setCurrentSearchIndex(-1);
      return;
    }
    const query = searchQuery.toLowerCase();
    const visibleFields = data.fields.filter((f: any) => !f.hidden);
    const matches: any[] = [];
    data.records.forEach((record: any, rIdx: number) => {
      visibleFields.forEach((field: any, cIdx: number) => {
         let val = record[field.id];
         if (val != null) {
            let strVal = '';
            if (field.type === 'attachment' && Array.isArray(val)) {
                strVal = val.map(v => v.name || v.url || '').join(' ');
            } else if (field.type === 'multiSelect' && Array.isArray(val)) {
                strVal = val.map(v => field.options?.find((o:any) => o.id === v)?.name || '').join(' ');
            } else if (field.type === 'singleSelect') {
                strVal = field.options?.find((o:any) => o.id === val)?.name || '';
            } else {
                strVal = String(val);
            }
            if (strVal.toLowerCase().includes(query)) {
                matches.push({ recordIndex: rIdx, fieldIndex: cIdx, recordId: record.id, fieldId: field.id });
            }
         }
      });
    });
    setSearchMatches(matches);
    setCurrentSearchIndex(matches.length > 0 ? 0 : -1);
  }, [searchQuery, data, showSearch]);

  const handleNextSearch = () => {
    if (searchMatches.length === 0) return;
    setCurrentSearchIndex((prev) => (prev + 1) % searchMatches.length);
  };

  const handlePrevSearch = () => {
    if (searchMatches.length === 0) return;
    setCurrentSearchIndex((prev) => (prev - 1 + searchMatches.length) % searchMatches.length);
  };

  const setData = (update: any) => {
    setTables(prev => {
      const idx = prev.findIndex(t => t.id === activeTableId);
      if (idx === -1) return prev;
      const curData = prev[idx].data;
      const newData = typeof update === 'function' ? update(curData) : update;
      if (newData === curData) return prev;
      const newTables = [...prev];
      newTables[idx] = { ...newTables[idx], data: newData };
      return newTables;
    });
  };

  const handleAddTable = (projectId: string | null = null) => {
    const newId = `table_${Date.now()}`;
    setTables(prev => [...prev, {
      id: newId,
      name: `New Table ${prev.length + 1}`,
      ...(projectId ? { projectId } : {}),
      data: {
        fields: [
          { id: 'fld_title', name: 'Text', type: 'text', width: 200 },
          { id: 'fld_status', name: 'Status', type: 'singleSelect', width: 140, options: [{id: 'opt1', name: 'TODO', color: 'bg-gray-100 text-gray-700'}] },
          { id: 'fld_date', name: 'Date', type: 'date', width: 140 },
          { id: 'fld_link', name: 'URL', type: 'url', width: 200 }
        ],
        records: [
          { id: `rec_${Date.now()}_1`, fld_title: '', fld_status: null, fld_date: null, fld_link: '' },
          { id: `rec_${Date.now()}_2`, fld_title: '', fld_status: null, fld_date: null, fld_link: '' }
        ]
      }
    }]);
    setActiveTableId(newId);
  };

  const handleRenameTable = (id: string, newName: string) => {
    setTables(prev => prev.map(t => t.id === id ? { ...t, name: newName } : t));
  };

  const handleDeleteTable = (id: string) => {
    if (tables.length === 1) {
      alert("Cannot delete the last table.");
      return;
    }
    const idx = tables.findIndex(t => t.id === id);
    const newTables = tables.filter(t => t.id !== id);
    setTables(newTables);
    if (activeTableId === id) {
      setActiveTableId(newTables[Math.max(0, idx - 1)].id);
    }
  };

  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const initialOssBucketRef = useRef('');
  
  useEffect(() => {
    if (showSettings) {
      initialOssBucketRef.current = String(modelSettings.oss?.bucket || '').trim();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSettings]);

  const handleSettingsClose = () => {
    const currentBucket = String(modelSettings.oss?.bucket || '').trim();
    const oldBucket = initialOssBucketRef.current;
    
    if (oldBucket && currentBucket && oldBucket !== currentBucket) {
      alert(`正在切换 OSS Bucket：\n\n旧 Bucket：${oldBucket}\n新 Bucket：${currentBucket}\n\n程序不会把旧 Bucket 的本地 CSV 上传到新 Bucket。\n保存后，新任务将使用新 Bucket；旧任务仍使用创建时的 OSS 配置。`);
    }
    
    setShowSettings(false);
  };
  const [showRowHeightMenu, setShowRowHeightMenu] = useState(false);
  
  const [userSettings, setUserSettings] = useState(() => {
    try {
       const saved = localStorage.getItem('bitable_user_settings');
       if (saved) return JSON.parse(saved);
    } catch (e) {}
    return { username: '' };
  });
  
  useEffect(() => {
    try {
      localStorage.setItem('bitable_user_settings', JSON.stringify(userSettings));
    } catch(e) {}
  }, [userSettings]);

  // Model settings
  const [modelSettings, setModelSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('bitable_model_settings_v2');
      if (saved) return withDefaultComfyUIProvider(JSON.parse(saved));
      // fallback to migration
      const savedV1 = localStorage.getItem('bitable_model_settings');
      if (savedV1) {
        const v1 = JSON.parse(savedV1);
        return withDefaultComfyUIProvider({
          text: {
            provider: v1.activeModel || 'openai',
            key: v1.activeModel === 'gemini' ? (v1.geminiKey || '') : (v1.openaiKey || ''),
            endpoint: v1.openaiEndpoint || 'https://api-inference.modelscope.cn/v1',
            modelName: v1.openaiModel || 'deepseek-ai/DeepSeek-V3.2',
          },
          image: {
            provider: 'openai',
            key: '',
            endpoint: 'https://api.openai.com/v1',
            modelName: 'dall-e-3'
          }
        });
      }
    } catch (e) {}
    return withDefaultComfyUIProvider({
      text: {
        provider: 'openai',
        key: '',
        endpoint: 'https://api-inference.modelscope.cn/v1',
        modelName: 'deepseek-ai/DeepSeek-V3.2'
      },
      image: {
        provider: 'openai',
        key: '',
        endpoint: 'https://api.openai.com/v1',
        modelName: 'dall-e-3'
      }
    });
  });
  const effectiveModelSettings = useMemo(() => withDefaultComfyUIProvider(modelSettings), [modelSettings]);

  useEffect(() => {
    try {
      localStorage.setItem('bitable_model_settings_v2', JSON.stringify(modelSettings));
    } catch(e) {}
  }, [modelSettings]);

  const [autoSaveSettings, setAutoSaveSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('bitable_autosave_settings');
      if (saved) return { enabled: false, interval: 5, folderName: '', ...JSON.parse(saved) };
    } catch (e) {}
    return { enabled: false, interval: 5, folderName: '' };
  });

  const dirHandleRef = useRef<any>(null);
  const permissionStateRef = useRef<string>('unknown');
  const isRequestingPermissionRef = useRef<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem('bitable_autosave_settings', JSON.stringify(autoSaveSettings));
    } catch(e) {}
  }, [autoSaveSettings]);

  useEffect(() => {
    if (autoSaveSettings.enabled) {
       getHandle('autosave_dir').then(async handle => {
           if (handle) {
               try {
                   dirHandleRef.current = handle;
                   permissionStateRef.current = await handle.queryPermission({ mode: 'readwrite' });
               } catch(e) {}
           }
       });
    }
  }, []);

  useEffect(() => {
     const handleUserGesture = () => {
         if (!autoSaveSettings.enabled || !dirHandleRef.current) return;
         if (permissionStateRef.current === 'granted' || permissionStateRef.current === 'denied') return;
         
         if (!isRequestingPermissionRef.current) {
             isRequestingPermissionRef.current = true;
             dirHandleRef.current.requestPermission({ mode: 'readwrite' }).then((state: string) => {
                 permissionStateRef.current = state;
                 isRequestingPermissionRef.current = false;
             }).catch((e: any) => {
                 console.error("Silent permission request failed:", e);
                 isRequestingPermissionRef.current = false;
             });
         }
     };

     window.addEventListener('click', handleUserGesture, { capture: true, passive: true });
     window.addEventListener('keydown', handleUserGesture, { capture: true, passive: true });

     return () => {
         window.removeEventListener('click', handleUserGesture, { capture: true });
         window.removeEventListener('keydown', handleUserGesture, { capture: true });
     };
  }, [autoSaveSettings.enabled]);

  const verifyPermission = async (fileHandle: any, readWrite: boolean) => {
    const options: any = {};
    if (readWrite) {
      options.mode = 'readwrite';
    }
    if ((await fileHandle.queryPermission(options)) === 'granted') {
      return true;
    }
    if ((await fileHandle.requestPermission(options)) === 'granted') {
      return true;
    }
    return false;
  };

  const tablesRef = useRef(tables);
  const projectNameRef = useRef(projectName);
  const tableActionExecutionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const agentGenerationApiRef = useRef<any | null>(null);
  const registerAgentGenerationApi = useCallback((api: any | null) => {
     agentGenerationApiRef.current = api;
  }, []);
  const tableActionCommitWaiterRef = useRef<{
     expectedTables: any[];
     resolve: () => void;
     reject: (error: Error) => void;
     timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  useEffect(() => {
     tablesRef.current = tables;
     const waiter = tableActionCommitWaiterRef.current;
     if (waiter && tables === waiter.expectedTables) {
        clearTimeout(waiter.timer);
        tableActionCommitWaiterRef.current = null;
        waiter.resolve();
     }
  }, [tables]);
  useEffect(() => {
     projectNameRef.current = projectName;
  }, [projectName]);

  const waitForTableActionCommit = (expectedTables: any[], timeoutMs = 12000) => {
     return new Promise<void>((resolve, reject) => {
        const previous = tableActionCommitWaiterRef.current;
        if (previous) {
           clearTimeout(previous.timer);
           previous.reject(new Error('A newer Table Action commit replaced the previous waiter.'));
        }
        const timer = setTimeout(() => {
           if (tableActionCommitWaiterRef.current?.expectedTables === expectedTables) {
              tableActionCommitWaiterRef.current = null;
           }
           reject(new Error(`Table Action React commit timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
        tableActionCommitWaiterRef.current = { expectedTables, resolve, reject, timer };
     });
  };

  const commitTablesFromAgent = async (nextTables: any[], nextRevision: number) => {
     tablesRef.current = nextTables;
     pendingWorkspaceRevisionRef.current = nextRevision;
     const commitPromise = waitForTableActionCommit(nextTables);
     setTables(nextTables);
     await commitPromise;
     workspaceRevisionRef.current = nextRevision;
  };

  const saveWorkspaceForAgent = async () => {
     const fileHandle = (window as any).activeProjectFileHandle;
     if (!fileHandle) {
        const error: any = new Error('No active project file is bound. Save the project once in the UI before calling workspace.save.');
        error.code = 'WORKSPACE_SAVE_UNAVAILABLE';
        throw error;
     }
     if (typeof fileHandle.queryPermission === 'function') {
        const permission = await fileHandle.queryPermission({ mode: 'readwrite' });
        if (permission !== 'granted') {
           const error: any = new Error('The active project file does not currently grant write permission.');
           error.code = 'PERMISSION_DENIED';
           throw error;
        }
     }
     const writable = await fileHandle.createWritable();
     await writable.write(JSON.stringify(tablesRef.current, null, 2));
     await writable.close();
     lastSavedRevisionRef.current = workspaceRevisionRef.current;
     return { saved: true, dirty: false, revision: workspaceRevisionRef.current, lastSavedRevision: lastSavedRevisionRef.current, filename: fileHandle.name || null };
  };


  const waitForAgentRuntimeTable = async (tableId: string, timeoutMs = 12000) => {
     const started = Date.now();
     while (Date.now() - started < timeoutMs) {
        if (activeTableIdRef.current === tableId && agentGenerationApiRef.current?.tableId === tableId) return;
        await new Promise(resolve => setTimeout(resolve, 25));
     }
     const err: any = new Error(`Table Action active-table runtime timed out after ${timeoutMs}ms.`);
     err.code = 'TABLE_RUNTIME_TIMEOUT';
     throw err;
  };

  const normalizeAgentJobStatus = (phase: string) => {
     if (phase === 'completed') return 'completed';
     if (phase === 'failed' || phase === 'submission_unknown') return 'failed';
     if (phase === 'cancelled') return 'cancelled';
     if (phase === 'preparing' || phase === 'uploading' || phase === 'creating') return 'queued';
     return 'running';
  };

  const sanitizeAgentJob = (job: any) => {
     if (!job) return null;
     return {
        jobId: job.localJobId,
        localJobId: job.localJobId,
        batchId: job.agentBatchId || null,
        idempotencyKey: job.agentIdempotencyKey || null,
        tableId: job.tableId || null,
        rowId: job.recordId || null,
        fieldId: job.fieldId || null,
        mediaType: job.mediaType || null,
        provider: job.provider || null,
        model: job.model || null,
        phase: job.phase || null,
        status: normalizeAgentJobStatus(job.phase || ''),
        taskId: job.taskId || null,
        resultUrl: job.resultUrl || null,
        localPath: job.localPath || job.finalPath || null,
        lastError: job.lastError || null,
        createdAt: job.createdAt || null,
        updatedAt: job.updatedAt || null,
        generationIndex: job.generationIndex ?? null,
        remoteSubmitted: !!job.taskId,
        retryable: !!job.taskId || !!job.resultUrl
     };
  };

  const waitForAgentGenerationWriteback = async (runtimeData: any, params: any, timeoutMs = 8000) => {
     const jobs = Array.isArray(runtimeData?.jobs) ? runtimeData.jobs : [];
     const completedRows = Array.isArray(runtimeData?.completedRows) ? runtimeData.completedRows : [];
     if (jobs.length === 0 && completedRows.length === 0) return;
     const tableId = String(params?.tableId || '');
     const fieldId = String(params?.fieldId || '');
     const started = Date.now();
     while (Date.now() - started < timeoutMs) {
        const table = tablesRef.current.find((t: any) => t.id === tableId);
        if (table) {
           const jobsCommitted = jobs.every((item: any) => {
              const row = table.data?.records?.find((r: any) => r.id === item.rowId);
              const value = row?.[fieldId];
              const arr = Array.isArray(value) ? value : value ? [value] : [];
              return arr.some((entry: any) => entry && typeof entry === 'object' && entry.jobId === item.jobId);
           });
           const textCommitted = completedRows.every((item: any) => {
              const row = table.data?.records?.find((r: any) => r.id === item.rowId);
              return row && row[fieldId] !== undefined && row[fieldId] !== null && row[fieldId] !== '';
           });
           if (jobsCommitted && textCommitted) return;
        }
        await new Promise(resolve => setTimeout(resolve, 25));
     }
     const err: any = new Error(`Generation writeback React commit timed out after ${timeoutMs}ms.`);
     err.code = 'GENERATION_WRITEBACK_TIMEOUT';
     throw err;
  };

  // Agent API exploration branch (Phase 3.5): table writes remain serialized and
  // runtime generation/job actions are delegated to the existing Grid + Job Center logic.
  useEffect(() => {
     const electronApi = (window as any).electronAPI;
     if (!electronApi?.onTableActionRequest || !electronApi?.sendTableActionResponse) return;

     const processTableActionPayload = async (payload: any) => {
        const bridgeId = payload?.bridgeId;
        if (!bridgeId) return;

        const idempotencyKey = String(payload?.request?.idempotencyKey || payload?.request?.params?.idempotencyKey || '').trim();
        const idempotencyFingerprint = JSON.stringify({ action: payload?.request?.action || null, params: payload?.request?.params || {} });
        if (idempotencyKey && tableActionIdempotencyRef.current.has(idempotencyKey)) {
           const stored = tableActionIdempotencyRef.current.get(idempotencyKey);
           if (stored.fingerprint !== idempotencyFingerprint) {
              electronApi.sendTableActionResponse(bridgeId, {
                 ok: false, version: '0.1', action: payload?.request?.action || null, requestId: payload?.request?.requestId || null,
                 workspaceRevision: workspaceRevisionRef.current,
                 error: { code: 'IDEMPOTENCY_CONFLICT', message: 'idempotencyKey was already used for a different action payload', retryable: false, details: { idempotencyKey } }
              });
              return;
           }
           const replay = structuredClone(stored.response);
           replay.data = { ...(replay.data || {}), idempotentReplay: true, originalWorkspaceRevision: replay.workspaceRevision };
           replay.workspaceRevision = workspaceRevisionRef.current;
           electronApi.sendTableActionResponse(bridgeId, replay);
           return;
        }

        if (idempotencyKey && tableActionInFlightRef.current.has(idempotencyKey)) {
           const inFlight = tableActionInFlightRef.current.get(idempotencyKey)!;
           if (inFlight.fingerprint !== idempotencyFingerprint) {
              electronApi.sendTableActionResponse(bridgeId, {
                 ok: false, version: '0.1', action: payload?.request?.action || null, requestId: payload?.request?.requestId || null,
                 workspaceRevision: workspaceRevisionRef.current,
                 error: { code: 'IDEMPOTENCY_CONFLICT', message: 'idempotencyKey is currently used by a different action payload', retryable: false, details: { idempotencyKey, inFlight: true } }
              });
              return;
           }
           const replay = structuredClone(await inFlight.promise);
           replay.data = { ...(replay.data || {}), idempotentReplay: true, joinedInFlight: true, originalWorkspaceRevision: replay.workspaceRevision };
           replay.workspaceRevision = workspaceRevisionRef.current;
           electronApi.sendTableActionResponse(bridgeId, replay);
           return;
        }

        let resolveInFlight: ((response: any) => void) | null = null;
        let inFlightEntry: { fingerprint: string; promise: Promise<any>; resolve: (response: any) => void } | null = null;
        if (idempotencyKey) {
           const promise = new Promise<any>(resolve => { resolveInFlight = resolve; });
           inFlightEntry = { fingerprint: idempotencyFingerprint, promise, resolve: response => resolveInFlight?.(response) };
           tableActionInFlightRef.current.set(idempotencyKey, inFlightEntry);
        }

        const snapshot = {
           tables: tablesRef.current,
           activeTableId: activeTableIdRef.current,
           projectName: projectNameRef.current,
           workspaceRevision: workspaceRevisionRef.current
        };

        let response: any;
        try {
           const result = executeTableActionRequest(payload.request, snapshot);
           response = result.response;

           if (response?.ok && result.nextWorkspace) {
              const nextTables = result.nextWorkspace.tables;
              const tablesChanged = JSON.stringify(nextTables) !== JSON.stringify(tablesRef.current);
              const nextActiveTableId = result.nextWorkspace.activeTableId || activeTableIdRef.current;
              const activeChanged = nextActiveTableId !== activeTableIdRef.current;

              // Data ACK: only acknowledge table mutations after React committed them.
              if (tablesChanged) {
                 const nextRevision = Number(response.workspaceRevision);
                 await commitTablesFromAgent(nextTables, Number.isInteger(nextRevision) ? nextRevision : workspaceRevisionRef.current + 1);
              }

              // Context ACK: table.activate/table.create must not return before the target Grid runtime is mounted.
              if (activeChanged) {
                 setActiveTableId(nextActiveTableId);
                 await waitForAgentRuntimeTable(nextActiveTableId);
              }

              if (tablesChanged && response.undoToken) {
                 if (tableActionHistoryRevisionRef.current !== snapshot.workspaceRevision) {
                    tableActionUndoRef.current.clear();
                    tableActionUndoOrderRef.current = [];
                 } else {
                    for (const token of tableActionUndoOrderRef.current.filter(token => tableActionUndoRef.current.get(token)?.state === 'undone')) {
                       tableActionUndoRef.current.delete(token);
                    }
                    tableActionUndoOrderRef.current = tableActionUndoOrderRef.current.filter(token => tableActionUndoRef.current.has(token));
                 }
                 const record = {
                    token: response.undoToken,
                    beforeTables: structuredClone(snapshot.tables),
                    afterTables: structuredClone(nextTables),
                    beforeActiveTableId: snapshot.activeTableId,
                    afterActiveTableId: nextActiveTableId,
                    beforeRevision: snapshot.workspaceRevision,
                    afterRevision: workspaceRevisionRef.current,
                    effects: structuredClone(response.effects || {}),
                    state: 'applied'
                 };
                 tableActionUndoRef.current.set(response.undoToken, record);
                 tableActionUndoOrderRef.current = [...tableActionUndoOrderRef.current.filter(token => token !== response.undoToken), response.undoToken].slice(-100);
                 tableActionHistoryRevisionRef.current = workspaceRevisionRef.current;
              }
           }

           const runtimeAction = response?.ok ? response?.data?.runtimeAction : null;
           const isDryRun = payload?.request?.dryRun === true;
           if(runtimeAction==='media.layer_duplicate'||runtimeAction==='media.layer_create'){
              const {params,target}=response.data;
              const data=snapshot.tables.find((t:any)=>t.id===params.tableId)!.data;
              const field=data.fields.find((f:any)=>f.id===target.fieldId)!;
              const row=data.records.find((r:any)=>r.id===target.rowId);
              if(field.type==='aiImage')response.data.outputConfig=imageOutputConfig(field,data.fields,row,runtimeAction==='media.layer_create'?response.data.items[0].url:undefined);
           }
           if (response?.ok && runtimeAction && !isDryRun) {
              let runtimeData: any = null;
              if(runtimeAction==='media.layer_create'){
                const {items,params,outputConfig}=response.data;
                const url=await electronApi.layerCommand({mode:'agent-create',items,output:outputConfig});
                try{
                  if(workspaceRevisionRef.current!==snapshot.workspaceRevision)throw Object.assign(new Error('表格已变化'),{code:'STALE_WORKSPACE'});
                  const tables=structuredClone(tablesRef.current);
                  const table=tables.find((t:any)=>t.id===params.tableId)!;
                  const group=bindCreatedLayers(table,params,items,url);
                  const revision=snapshot.workspaceRevision+1;
                  await commitTablesFromAgent(tables,revision);
                  runtimeData={url,group:group[0].layer.group,items:group,revision};
                }catch(e:any){
                  throw Object.assign(new Error(e.message+'，已生成文件，请核对绑定状态 '+url),{
                    code:e.code||'WRITE_CONFLICT',details:{createdFile:url}
                  });
                }
              }else if(runtimeAction==='media.layer_duplicate'||runtimeAction==='media.layer_detach'){
                const {items,params:p}=response.data;
                const copy=runtimeAction==='media.layer_duplicate';
                const {mode,target,outputConfig}=response.data;
                const command=copy?(mode==='independent'?'agent-new-full':'agent-new'):'agent-detach';
                const files=await (window as any).electronAPI.layerCommand({mode:command,items,id:p.id,output:outputConfig});
                if(workspaceRevisionRef.current!==snapshot.workspaceRevision)throw Object.assign(new Error('表格已变化，未绑定新文件 '+files),{code:'STALE_WORKSPACE'});
                const tables=structuredClone(tablesRef.current);
                const table=tables.find((t:any)=>t.id===p.tableId)!;
                const url=Array.isArray(files)?files[0]:files;
                const next=copy?versionItems(items,files):items.map((v:any)=>v.layer.id===p.id?{...v,url,name:url.split(/[\\/]/).pop()}:v);
                if(copy)appendLayerVersion(table,target,next);
                else {
                  const row=table.data.records.find((r:any)=>r.id===p.rowId)!;
                  row[p.fieldId]=row[p.fieldId].map((v:any)=>v.layer?.group===p.group&&v.layer.id===p.id?next.find((i:any)=>i.layer.id===p.id):v);
                }
                await commitTablesFromAgent(tables,snapshot.workspaceRevision+1);
                runtimeData={url,mode,target,group:next[0].layer.group,items:next,revision:snapshot.workspaceRevision+1};
              }else if(runtimeAction==='media.layer_compose'){
                const url=await (window as any).electronAPI.layerCommand({mode:'agent',items:response.data.items});
                window.dispatchEvent(new CustomEvent('layers-refreshed',{detail:url}));
                runtimeData={url,group:response.data.group};
              }else if (runtimeAction === 'context.get_current' || runtimeAction === 'row.query' || runtimeAction === 'generation.get_capabilities' || runtimeAction === 'generation.preview' || runtimeAction === 'generation.run' || runtimeAction === 'media.list_crop_presets' || runtimeAction === 'media.smart_crop_preview' || runtimeAction === 'media.smart_crop_apply') {
                 const runtimeParams = response.data.params || {};
                 if (runtimeAction.startsWith('media.smart_crop_') && runtimeParams.tableId && runtimeParams.tableId !== activeTableIdRef.current) {
                    setActiveTableId(runtimeParams.tableId);
                    await waitForAgentRuntimeTable(runtimeParams.tableId);
                 }
                 const runtime = agentGenerationApiRef.current;
                 if (!runtime) {
                    const err: any = new Error('Interactive Agent runtime is unavailable. Open the target table in AI Table Studio and retry.');
                    err.code = 'AGENT_RUNTIME_UNAVAILABLE';
                    throw err;
                 }
                 if (runtimeAction === 'context.get_current') {
                    runtimeData = await runtime.getContext();
                    runtimeData = { ...response.data, ...runtimeData, runtimeRequired: undefined, runtimeAction: undefined, params: undefined };
                 } else if (runtimeAction === 'row.query') {
                    runtimeData = await runtime.queryRows(response.data.params);
                 } else if (runtimeAction === 'generation.get_capabilities') {
                    runtimeData = await runtime.getGenerationCapabilities();
                 } else if (runtimeAction === 'generation.preview') {
                    runtimeData = await runtime.preview(response.data.params);
                 } else if (runtimeAction === 'media.list_crop_presets') {
                    runtimeData = await runtime.listCropPresets();
                 } else if (runtimeAction === 'media.smart_crop_preview') {
                    runtimeData = await runtime.previewSmartCrop(runtimeParams);
                 } else if (runtimeAction === 'media.smart_crop_apply') {
                    const result = await runtime.applySmartCrop(runtimeParams);
                    const mediaPatches = Array.isArray(result?.mediaPatches) ? result.mediaPatches : [];
                    const currentTables = tablesRef.current;
                    const tableIndex = currentTables.findIndex((table: any) => table.id === runtimeParams.tableId);
                    if (tableIndex < 0) {
                       const err: any = new Error(`Table not found: ${runtimeParams.tableId}`);
                       err.code = 'TABLE_NOT_FOUND';
                       throw err;
                    }
                    const beforeTables = structuredClone(currentTables);
                    const nextTables = structuredClone(currentTables);
                    const targetTable = nextTables[tableIndex];
                    const writeback = applySmartCropMediaPatches(mediaPatches, targetTable.data.records);
                    const updates = writeback.updates;
                    for (const update of updates) {
                       const row = targetTable.data.records.find((item: any) => item.id === update.recordId);
                       if (row) row[update.fieldId] = update.value;
                    }
                    const writebackFailures = writeback.skipped.map((issue: any) => ({
                       rowId: issue.rowId,
                       fieldId: issue.fieldId,
                       index: issue.index,
                       code: issue.code,
                       error: issue.error,
                       details: issue.details
                    }));
                    const safeResult = {
                       ...result,
                       mediaPatches: undefined,
                       applied: writeback.applied,
                       failed: [...(Array.isArray(result?.failed) ? result.failed : []), ...writebackFailures]
                    };
                    if (updates.length) {
                       const nextRevision = workspaceRevisionRef.current + 1;
                       await commitTablesFromAgent(nextTables, nextRevision);
                       const undoToken = `undo_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
                       tableActionUndoRef.current.set(undoToken, {
                          token: undoToken,
                          beforeTables,
                          afterTables: structuredClone(nextTables),
                          beforeActiveTableId: activeTableIdRef.current,
                          afterActiveTableId: activeTableIdRef.current,
                          beforeRevision: nextRevision - 1,
                          afterRevision: nextRevision,
                          state: 'applied',
                          effects: { rowsAffected: new Set(updates.map((item: any) => item.recordId)).size, cellsAffected: updates.length, mediaAffected: writeback.applied }
                       });
                       tableActionUndoOrderRef.current = [...tableActionUndoOrderRef.current, undoToken].slice(-100);
                       tableActionHistoryRevisionRef.current = nextRevision;
                       response.undoToken = undoToken;
                       response.workspaceRevision = nextRevision;
                       runtimeData = { ...safeResult, workspaceChanged: true, revision: nextRevision, effects: { rowsAffected: new Set(updates.map((item: any) => item.recordId)).size, cellsAffected: updates.length, mediaAffected: writeback.applied } };
                    } else {
                       runtimeData = { ...safeResult, workspaceChanged: false };
                    }
                 } else {
                    runtimeData = await runtime.run(response.data.params);
                    if (!runtimeData?.idempotentReplay) {
                       await waitForAgentGenerationWriteback(runtimeData, response.data.params);
                    }
                 }
               } else if (runtimeAction === 'job.list') {
                  const params = response.data.params || {};
                  let jobs = (await electronApi.listNetworkJobs()) || [];
                 if (params.tableId) jobs = jobs.filter((job: any) => job.tableId === params.tableId);
                 if (params.batchId) jobs = jobs.filter((job: any) => job.agentBatchId === params.batchId);
                 if (Array.isArray(params.status) && params.status.length > 0) {
                    jobs = jobs.filter((job: any) => params.status.includes(job.phase) || params.status.includes(normalizeAgentJobStatus(job.phase || '')));
                 }
                  jobs.sort((a: any, b: any) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
                  const limit = Math.max(1, Math.min(500, Number(params.limit) || 100));
                  const fullJobs = jobs.slice(0, limit).map(sanitizeAgentJob);
                  const summaryFields = ['jobId', 'batchId', 'tableId', 'rowId', 'fieldId', 'provider', 'model', 'phase', 'status', 'taskId', 'updatedAt'];
                  const selectedFields = Array.isArray(params.fields) && params.fields.length > 0
                     ? [...new Set(['jobId', ...params.fields.map(String)])]
                     : params.detail === 'full' ? null : summaryFields;
                  const projectedJobs = selectedFields
                     ? fullJobs.map((job: any) => Object.fromEntries(selectedFields.filter(key => key in job).map(key => [key, job[key]])))
                     : fullJobs;
                  runtimeData = { detail: selectedFields ? 'summary' : 'full', fields: selectedFields, jobs: projectedJobs, totalMatched: jobs.length };
               } else if (runtimeAction === 'job.get') {
                 const job = await electronApi.queryNetworkJob(response.data.params.jobId);
                 if (!job) {
                    const err: any = new Error(`Job not found: ${response.data.params.jobId}`);
                    err.code = 'JOB_NOT_FOUND';
                    throw err;
                 }
                 runtimeData = { job: sanitizeAgentJob(job) };
              } else if (runtimeAction === 'job.retry') {
                 const jobId = response.data.params.jobId;
                 const job = await electronApi.queryNetworkJob(jobId);
                 if (!job) {
                    const err: any = new Error(`Job not found: ${jobId}`);
                    err.code = 'JOB_NOT_FOUND';
                    throw err;
                 }
                 if (job.resultUrl || job.phase === 'generated' || job.phase === 'downloading') {
                    await electronApi.retryDownloadJob(jobId);
                    runtimeData = { jobId, action: 'resume_download', reusedTaskId: !!job.taskId, taskId: job.taskId || null };
                 } else if (job.taskId) {
                    await electronApi.continueNetworkJobPolling(jobId);
                    runtimeData = { jobId, action: 'resume_polling', reusedTaskId: true, taskId: job.taskId };
                 } else {
                    const err: any = new Error('Job has no durable taskId/resultUrl. Phase 3 will not resubmit a paid generation automatically.');
                    err.code = 'JOB_NOT_RETRYABLE';
                    throw err;
                 }
               } else if (runtimeAction === 'job.cancel') {
                 const result = await electronApi.cancelNetworkJob(response.data.params.jobId);
                 if (!result?.ok) {
                    const err: any = new Error(result?.message || `Unable to cancel job: ${response.data.params.jobId}`);
                    err.code = result?.code || 'JOB_NOT_FOUND';
                    throw err;
                 }
                  runtimeData = result;
               } else if (runtimeAction === 'job.cleanup_stale.preview' || runtimeAction === 'job.cleanup_stale') {
                  if (typeof electronApi.inspectNetworkJobStale !== 'function') {
                     const err: any = new Error('The running Electron preload does not support Phase 4.7 stale Job inspection. Restart AI Table Studio and retry.');
                     err.code = 'RUNTIME_VERSION_MISMATCH';
                     throw err;
                  }
                  const params = response.data.params || {};
                  const staleAfterMs = Number(params.staleAfterMinutes || 30) * 60 * 1000;
                  const requestedIds = Array.isArray(params.jobIds) ? new Set(params.jobIds.map(String)) : null;
                  let jobs = ((await electronApi.listNetworkJobs()) || []).filter((job: any) => job.tableId === params.tableId);
                  if (requestedIds) jobs = jobs.filter((job: any) => requestedIds.has(String(job.localJobId)));
                  jobs.sort((a: any, b: any) => new Date(a.updatedAt || a.createdAt || 0).getTime() - new Date(b.updatedAt || b.createdAt || 0).getTime());
                  jobs = jobs.slice(0, Math.max(1, Math.min(500, Number(params.limit) || 100)));
                  const inspections = [];
                  for (const job of jobs) {
                     inspections.push(await electronApi.inspectNetworkJobStale(job.localJobId, { staleAfterMs }));
                  }
                  const candidates = inspections.filter((item: any) => item?.eligible === true);
                  const protectedItems = inspections.filter((item: any) => item?.eligible !== true);
                  const protectedByReason = protectedItems.reduce((counts: any, item: any) => {
                     const code = item?.code || 'UNKNOWN'; counts[code] = (counts[code] || 0) + 1; return counts;
                  }, {});
                  const notFoundJobIds = requestedIds
                     ? [...requestedIds].filter(jobId => !jobs.some((job: any) => String(job.localJobId) === jobId))
                     : [];
                  const baseReport: any = {
                     tableId: params.tableId,
                     staleAfterMinutes: Number(params.staleAfterMinutes || 30),
                     scanned: jobs.length,
                     candidates,
                     candidateCount: candidates.length,
                     protectedCount: protectedItems.length,
                     protectedByReason,
                     notFoundJobIds
                  };
                  if (params.includeProtected === true || requestedIds) baseReport.protected = protectedItems;
                  if (runtimeAction === 'job.cleanup_stale.preview') {
                     runtimeData = { ...baseReport, preview: true, workspaceChanged: false, filesDeleted: 0 };
                  } else {
                     const cancelResults = [];
                     for (const candidate of candidates) {
                        const result = await electronApi.cancelNetworkJob(candidate.jobId);
                        cancelResults.push({ jobId: candidate.jobId, ...result });
                     }
                     const cancelledIds = cancelResults
                        .filter((item: any) => item?.ok && item?.localCancelled === true && item?.phase === 'cancelled')
                        .map((item: any) => String(item.jobId));
                     const cellCleanup = removeNetworkJobPlaceholders(tablesRef.current, cancelledIds, { tableId: params.tableId });
                     let revision = workspaceRevisionRef.current;
                     if (cellCleanup.affectedCells > 0) {
                        revision += 1;
                        await commitTablesFromAgent(cellCleanup.tables, revision);
                        response.workspaceRevision = revision;
                     }
                     const historyResults = [];
                     for (const jobId of cancelledIds) {
                        try {
                           await electronApi.deleteNetworkJob(jobId);
                           historyResults.push({ jobId, deleted: true });
                        } catch (error: any) {
                           historyResults.push({ jobId, deleted: false, error: error?.message || String(error) });
                        }
                     }
                     runtimeData = {
                        ...baseReport,
                        preview: false,
                        cleanedJobIds: historyResults.filter(item => item.deleted).map(item => item.jobId),
                        cleanedCount: historyResults.filter(item => item.deleted).length,
                        cancelledCount: cancelledIds.length,
                        cancelResults,
                        historyResults,
                        cellCleanup: {
                           removedPlaceholders: cellCleanup.removedPlaceholders,
                           affectedRows: cellCleanup.affectedRows,
                           affectedCells: cellCleanup.affectedCells,
                           changes: cellCleanup.changes
                        },
                        filesDeleted: 0,
                        remoteCancelled: false,
                        workspaceChanged: cellCleanup.affectedCells > 0,
                        revision,
                        effects: { rowsAffected: cellCleanup.affectedRows, cellsAffected: cellCleanup.affectedCells }
                     };
                  }
               } else if (runtimeAction === 'workspace.get_dirty_state') {
                 runtimeData = {
                    dirty: workspaceRevisionRef.current !== lastSavedRevisionRef.current,
                    revision: workspaceRevisionRef.current,
                    lastSavedRevision: lastSavedRevisionRef.current,
                    hasBoundProjectFile: !!(window as any).activeProjectFileHandle
                 };
              } else if (runtimeAction === 'workspace.save') {
                 runtimeData = await saveWorkspaceForAgent();
              } else if (runtimeAction === 'undo.get_status') {
                 const records = tableActionUndoOrderRef.current.map(token => tableActionUndoRef.current.get(token)).filter(Boolean);
                 const historyCurrent = tableActionHistoryRevisionRef.current === workspaceRevisionRef.current;
                 runtimeData = {
                    canUndo: historyCurrent && [...records].reverse().some(record => record.state === 'applied'),
                    canRedo: historyCurrent && records.some(record => record.state === 'undone'),
                    revision: workspaceRevisionRef.current,
                    entries: records.slice(-20).reverse().map(record => ({
                       undoToken: record.token, state: record.state, beforeRevision: record.beforeRevision,
                       afterRevision: record.afterRevision, undoRevision: record.undoRevision || null
                    }))
                 };
              } else if (runtimeAction === 'undo.apply' || runtimeAction === 'redo.apply') {
                 const requestedToken = String(response.data.params?.undoToken || '').trim();
                 const ordered = tableActionUndoOrderRef.current.map(token => tableActionUndoRef.current.get(token)).filter(Boolean);
                 const eligible = runtimeAction === 'undo.apply'
                    ? [...ordered].reverse().find(item => item.state === 'applied')
                    : ordered.find(item => item.state === 'undone');
                 const record = requestedToken ? tableActionUndoRef.current.get(requestedToken) : eligible;
                 if (!record) {
                    const err: any = new Error(requestedToken ? `Undo token not found: ${requestedToken}` : `No ${runtimeAction === 'undo.apply' ? 'undo' : 'redo'} entry is available at the current revision.`);
                    err.code = 'UNDO_NOT_AVAILABLE';
                    throw err;
                 }
                 if (tableActionHistoryRevisionRef.current !== workspaceRevisionRef.current || record !== eligible) {
                    const err: any = new Error('Workspace changed after this undo entry was created. Refusing to overwrite newer UI edits.');
                    err.code = 'STALE_WORKSPACE';
                    throw err;
                 }
                 const nextTables = structuredClone(runtimeAction === 'undo.apply' ? record.beforeTables : record.afterTables);
                 const nextActiveTableId = runtimeAction === 'undo.apply' ? record.beforeActiveTableId : record.afterActiveTableId;
                 const nextRevision = workspaceRevisionRef.current + 1;
                 await commitTablesFromAgent(nextTables, nextRevision);
                 if (nextActiveTableId && nextActiveTableId !== activeTableIdRef.current) setActiveTableId(nextActiveTableId);
                 if (runtimeAction === 'undo.apply') {
                    record.state = 'undone';
                    record.undoRevision = nextRevision;
                 } else {
                    record.state = 'applied';
                    record.afterRevision = nextRevision;
                    record.undoRevision = null;
                 }
                 tableActionHistoryRevisionRef.current = nextRevision;
                 runtimeData = { undoToken: record.token, action: runtimeAction === 'undo.apply' ? 'undo' : 'redo', revision: nextRevision, workspaceChanged: true };
                 runtimeData.effects = structuredClone(record.effects || {});
                 response.workspaceRevision = nextRevision;
              } else if (runtimeAction === 'job.get_result') {
                 const job = await electronApi.queryNetworkJob(response.data.params.jobId);
                 if (!job) {
                    const err: any = new Error(`Job not found: ${response.data.params.jobId}`);
                    err.code = 'JOB_NOT_FOUND';
                    throw err;
                 }
                 runtimeData = {
                    jobId: job.localJobId,
                    phase: job.phase || null,
                    result: {
                       url: job.resultUrl || null,
                       localPath: job.localPath || job.finalPath || null,
                       mediaType: job.mediaType || null,
                       ready: !!(job.localPath || job.finalPath || job.resultUrl)
                    }
                 };
              } else if (runtimeAction === 'job.bind_result') {
                 const params = response.data.params;
                 const job = await electronApi.queryNetworkJob(params.jobId);
                 if (!job) {
                    const err: any = new Error(`Job not found: ${params.jobId}`);
                    err.code = 'JOB_NOT_FOUND';
                    throw err;
                 }
                 const source = job.localPath || job.finalPath || job.resultUrl;
                 if (!source) {
                    const err: any = new Error('Job has no result URL or local file to bind.');
                    err.code = 'JOB_RESULT_NOT_READY';
                    throw err;
                 }
                 const target = params.target;
                 const currentTables = tablesRef.current;
                 const tableIndex = currentTables.findIndex((table: any) => table.id === target.tableId);
                 const targetTable = currentTables[tableIndex];
                 const rowIndex = targetTable?.data?.records?.findIndex((row: any) => row.id === target.rowId) ?? -1;
                 const field = targetTable?.data?.fields?.find((item: any) => item.id === target.fieldId);
                 if (tableIndex < 0) { const err: any = new Error(`Table not found: ${target.tableId}`); err.code = 'TABLE_NOT_FOUND'; throw err; }
                 if (rowIndex < 0) { const err: any = new Error(`Row not found: ${target.rowId}`); err.code = 'ROW_NOT_FOUND'; throw err; }
                 if (!field) { const err: any = new Error(`Field not found: ${target.fieldId}`); err.code = 'FIELD_NOT_FOUND'; throw err; }
                 if (!['attachment', 'aiImage', 'aiVideo', 'url'].includes(field.type)) { const err: any = new Error('Target field is not media-capable.'); err.code = 'INVALID_FIELD_TYPE'; throw err; }
                 const beforeTables = structuredClone(currentTables);
                 const currentValue = targetTable.data.records[rowIndex][target.fieldId];
                 const existing = Array.isArray(currentValue) ? currentValue : currentValue ? [currentValue] : [];
                 const item = { url: source, jobId: job.localJobId, mediaType: job.mediaType || undefined };
                 const value = field.type === 'url' ? source : params.mode === 'replace' ? [item] : [...existing, item];
                 const nextTables = structuredClone(currentTables);
                 nextTables[tableIndex].data.records[rowIndex][target.fieldId] = value;
                 const nextRevision = workspaceRevisionRef.current + 1;
                 await commitTablesFromAgent(nextTables, nextRevision);
                 const undoToken = `undo_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
                 tableActionUndoRef.current.set(undoToken, {
                    token: undoToken, beforeTables, afterTables: structuredClone(nextTables),
                    beforeActiveTableId: activeTableIdRef.current, afterActiveTableId: activeTableIdRef.current,
                    beforeRevision: nextRevision - 1, afterRevision: nextRevision, state: 'applied',
                    effects: { rowsAffected: 1, cellsAffected: 1, mediaAffected: 1 }
                 });
                 tableActionUndoOrderRef.current = [...tableActionUndoOrderRef.current, undoToken].slice(-100);
                 tableActionHistoryRevisionRef.current = nextRevision;
                 response.undoToken = undoToken;
                 response.workspaceRevision = nextRevision;
                 runtimeData = { jobId: job.localJobId, target, source, workspaceChanged: true, effects: { rowsAffected: 1, cellsAffected: 1, mediaAffected: 1 } };
              } else if (runtimeAction === 'job.delete_history') {
                 const jobId = response.data.params.jobId;
                 const job = await electronApi.queryNetworkJob(jobId);
                 if (!job) { const err: any = new Error(`Job not found: ${jobId}`); err.code = 'JOB_NOT_FOUND'; throw err; }
                 await electronApi.deleteNetworkJob(jobId);
                 runtimeData = { jobId, deleted: true };
              } else if (runtimeAction.startsWith('batch.')) {
                 const params = response.data.params || {};
                 const allJobs = (await electronApi.listNetworkJobs()) || [];
                 const summarize = (batchId: string, jobs: any[]) => {
                    const counts: any = { total: jobs.length, queued: 0, running: 0, completed: 0, failed: 0, cancelled: 0 };
                    jobs.forEach((job: any) => { const status = normalizeAgentJobStatus(job.phase || ''); counts[status] = (counts[status] || 0) + 1; });
                    return { batchId, counts, createdAt: jobs.map((job: any) => job.createdAt).filter(Boolean).sort()[0] || null, updatedAt: jobs.map((job: any) => job.updatedAt).filter(Boolean).sort().at(-1) || null };
                 };
                 if (runtimeAction === 'batch.list') {
                    const groups = new Map<string, any[]>();
                    allJobs.filter((job: any) => job.agentBatchId).forEach((job: any) => groups.set(job.agentBatchId, [...(groups.get(job.agentBatchId) || []), job]));
                    runtimeData = { batches: [...groups].map(([batchId, jobs]) => summarize(batchId, jobs)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) };
                 } else {
                    const batchId = String(params.batchId);
                    const jobs = allJobs.filter((job: any) => job.agentBatchId === batchId);
                    if (!jobs.length) { const err: any = new Error(`Batch not found: ${batchId}`); err.code = 'BATCH_NOT_FOUND'; throw err; }
                    if (runtimeAction === 'batch.get') runtimeData = { batch: summarize(batchId, jobs), jobs: jobs.map(sanitizeAgentJob) };
                    else if (runtimeAction === 'batch.list_results') runtimeData = { batchId, results: jobs.filter((job: any) => job.localPath || job.finalPath || job.resultUrl).map((job: any) => ({ jobId: job.localJobId, rowId: job.recordId || null, fieldId: job.fieldId || null, localPath: job.localPath || job.finalPath || null, resultUrl: job.resultUrl || null })) };
                    else if (runtimeAction === 'batch.cancel') {
                       const results = [];
                       for (const job of jobs.filter((item: any) => !['completed', 'cancelled'].includes(item.phase))) results.push(await electronApi.cancelNetworkJob(job.localJobId));
                       runtimeData = { batchId, cancelled: results.filter((item: any) => item?.ok).length, results };
                    } else {
                       const results = [];
                       for (const job of jobs.filter((item: any) => ['failed', 'submission_unknown'].includes(item.phase))) {
                          if (job.resultUrl) { await electronApi.retryDownloadJob(job.localJobId); results.push({ jobId: job.localJobId, action: 'resume_download' }); }
                          else if (job.taskId) { await electronApi.continueNetworkJobPolling(job.localJobId); results.push({ jobId: job.localJobId, action: 'resume_polling' }); }
                          else results.push({ jobId: job.localJobId, action: 'rejected', code: 'JOB_NOT_RETRYABLE' });
                       }
                       runtimeData = { batchId, results, retried: results.filter((item: any) => item.action !== 'rejected').length };
                    }
                 }
              } else if (runtimeAction.startsWith('export.')) {
                 const params = response.data.params || {};
                 const table = tablesRef.current.find((item: any) => item.id === params.tableId);
                 if (!table) { const err: any = new Error(`Table not found: ${params.tableId}`); err.code = 'TABLE_NOT_FOUND'; throw err; }
                 const selectedFieldIds = Array.isArray(params.fieldIds) && params.fieldIds.length ? params.fieldIds.map(String) : table.data.fields.map((field: any) => field.id);
                 const fields = table.data.fields.filter((field: any) => selectedFieldIds.includes(field.id));
                 const selectedRows = Array.isArray(params.rowIds) && params.rowIds.length ? table.data.records.filter((row: any) => params.rowIds.includes(row.id)) : table.data.records;
                 const units:any[]=[];
                 selectedRows.forEach((row: any) => fields.forEach((field: any) => {
                    if (!['attachment', 'aiImage', 'aiVideo', 'url'].includes(field.type)) return;
                    const values = Array.isArray(row[field.id]) ? row[field.id] : row[field.id] ? [row[field.id]] : [];
                    for(const unit of exportUnits(values,params.layerScope,params.ratings)){
                      const prefix=[row.id,field.id,unit.index].join('_')+'_';
                      const name=(prefix+(unit.item?.name||unit.url.split(/[\\/]/).pop()||'media')).replace(/[<>:"/\\|?*]/g,'_');
                      units.push({...unit,name,stem:name.replace(/\.png$/i,''),files:unit.files.map(file=>({...file,rowId:row.id,fieldId:field.id}))});
                    }
                 }));
                 const planned=nameUnits(units);
                 const checked=params.folderPath && electronApi?.getLocalFileStatus
                   ? await avoidGroupCollisions(planned,async (_,name)=>(await electronApi.getLocalFileStatus(params.folderPath+'/'+name))?.exists===true)
                   : planned;
                 const attachments=checked.map(({item,url,zipPath,batch,...file})=>({...file,source:url,name:item?.name||url.split(/[\\/]/).pop()}));
                 if (runtimeAction === 'export.preview') {
                    runtimeData = { tableId: table.id, tableName: table.name, format: params.format || 'csv', rows: selectedRows.length, fields: fields.length, attachments: attachments.length, folderPath: params.folderPath || null, mayOverwrite: false, ...(params.format==='attachments'?{files:attachments,layerScope:params.layerScope||'cover'}:{}) };
                 } else if (runtimeAction === 'export.attachments') {
                    const files = [];
                    for (const item of attachments) {
                       const {filename}=item;
                       const savedPath = await electronApi.downloadFile({ url: item.source, filename, folderPath: params.folderPath });
                       files.push({ ...item, filename, savedPath });
                    }
                    runtimeData = { tableId: table.id, files, exported: files.length };
                 } else {
                    const toPlain = (value: any) => Array.isArray(value) ? value.map(toPlain).join(' | ') : value && typeof value === 'object' ? (value.name || value.url || JSON.stringify(value)) : value ?? '';
                    let content = '';
                    let filename = String(params.filename || `${table.name}.${runtimeAction === 'export.csv' ? 'csv' : 'json'}`);
                    let mime = 'application/json';
                    if (runtimeAction === 'export.csv') {
                       const quote = (value: any) => `"${String(value).replace(/"/g, '""')}"`;
                       content = [fields.map((field: any) => quote(field.name)).join(','), ...selectedRows.map((row: any) => fields.map((field: any) => quote(toPlain(row[field.id]))).join(','))].join('\r\n');
                       mime = 'text/csv';
                    } else {
                       content = JSON.stringify({ table: { id: table.id, name: table.name }, fields, rows: selectedRows }, null, 2);
                    }
                    const encoded = btoa(unescape(encodeURIComponent(content)));
                    const savedPath = await electronApi.downloadFile({ url: `data:${mime};base64,${encoded}`, filename, folderPath: params.folderPath });
                    runtimeData = { tableId: table.id, filename, savedPath, rows: selectedRows.length, fields: fields.length };
                 }
              }

              response.data = runtimeData || {};
              if (runtimeData?.effects) response.effects = { ...response.effects, ...runtimeData.effects };
              if (Array.isArray(runtimeData?.failedRows) && runtimeData.failedRows.length > 0) {
                 response.warnings = [...(response.warnings || []), `${runtimeData.failedRows.length} row(s) failed during generation submission.`];
              }
              if (runtimeData?.revision !== undefined) response.workspaceRevision = runtimeData.revision;
           }

           if (response?.ok && idempotencyKey && !isDryRun && getActionMetadata(payload?.request?.action)?.write) {
              tableActionIdempotencyRef.current.set(idempotencyKey, { fingerprint: idempotencyFingerprint, response: structuredClone(response) });
              if (tableActionIdempotencyRef.current.size > 500) {
                 const oldest = tableActionIdempotencyRef.current.keys().next().value;
                 if (oldest) tableActionIdempotencyRef.current.delete(oldest);
              }
           }
        } catch (error: any) {
           response = {
              ok: false,
              version: '0.1',
              action: payload?.request?.action || null,
              requestId: payload?.request?.requestId || null,
              error: {
                 code: error?.code || 'INTERNAL_ERROR',
                 message: error?.message || String(error),
                 retryable: error?.retryable === true || error?.code === 'GENERATION_RUNTIME_UNAVAILABLE',
                 details: error?.details && typeof error.details === 'object' ? error.details : {}
              }
           };
        }
        if (idempotencyKey && inFlightEntry && tableActionInFlightRef.current.get(idempotencyKey) === inFlightEntry) {
           inFlightEntry.resolve(structuredClone(response));
           tableActionInFlightRef.current.delete(idempotencyKey);
        }
        electronApi.sendTableActionResponse(bridgeId, response);
     };

     const unsubscribe = electronApi.onTableActionRequest((payload: any) => {
        const task = tableActionExecutionQueueRef.current.then(
           () => processTableActionPayload(payload),
           () => processTableActionPayload(payload)
        );
        // Do not let one failed request stop later Agent actions from running.
        tableActionExecutionQueueRef.current = task.catch(() => undefined);
     });

     return () => {
        if (typeof unsubscribe === 'function') unsubscribe();
        const waiter = tableActionCommitWaiterRef.current;
        if (waiter) {
           clearTimeout(waiter.timer);
           tableActionCommitWaiterRef.current = null;
           waiter.reject(new Error('Table Action renderer bridge was disposed.'));
        }
     };
  }, []);

  useEffect(() => {
    if (!autoSaveSettings.enabled) return;
    
    const intervalId = setInterval(async () => {
      try {
        if (!dirHandleRef.current) return;
        
        // Prepare clean data for ENTIRE project
        const projectData = tablesRef.current.map(tbl => {
           const validFieldIds = new Set(['id', ...tbl.data.fields.map((f: any) => f.id)]);
           const cleanRecords = tbl.data.records.map((r: any) => {
              const cleanR: any = {};
              for (const key in r) {
                if (validFieldIds.has(key)) {
                  cleanR[key] = r[key];
                }
              }
              tbl.data.fields.forEach((f: any) => {
                if (f.type === 'formula') {
                  cleanR[f.id] = computeFormulaValue(f, r, tbl.data.fields);
                }
              });
              return cleanR;
           });
           return { ...tbl, data: { ...tbl.data, records: cleanRecords } };
        });
        
        const jsonStr = JSON.stringify(projectData, null, 2);

        const currentHandle = (window as any).activeProjectFileHandle;
        let backupFileName = 'bitable_backup.backup';
        if (currentHandle && currentHandle.name) {
           const baseName = currentHandle.name.replace(/\.[^/.]+$/, '');
           backupFileName = `${baseName}.backup`;
        } else {
           const activeTableName = tablesRef.current[0]?.name || 'Untitled';
           backupFileName = `${activeTableName}.backup`;
        }

        // Write to file (we can try verifyPermission first but normally it prompts correctly if needed upon createWritable, but browsers might block without user gesture. If it fails, that's fine, we log it)
        if ((await dirHandleRef.current.queryPermission({ mode: 'readwrite' })) !== 'granted') {
           return;
        }

        const fileHandle = await dirHandleRef.current.getFileHandle(backupFileName, { create: true });
        
        // We only write if permission is already granted, avoid blocking prompts in interval
        if ((await fileHandle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
           return;
        }

        const writable = await fileHandle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        console.log(`Auto-saved project backup to ${backupFileName} at`, new Date().toLocaleTimeString());
      } catch (err) {
        console.error("Auto-save failed:", err);
      }
    }, (autoSaveSettings.interval || 5) * 60 * 1000);

    return () => clearInterval(intervalId);
  }, [autoSaveSettings.enabled, autoSaveSettings.interval]);

  const isValueEqual = (a: any, b: any) => {
      if (a === b) return true;
      if ((a === undefined || a === null || a === '') && (b === undefined || b === null || b === '')) return true;
      if (Array.isArray(a) && Array.isArray(b)) {
          if (a.length !== b.length) return false;
          for (let i = 0; i < a.length; i++) {
              if (typeof a[i] === 'object' && typeof b[i] === 'object') {
                  if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
              } else if (a[i] !== b[i]) return false;
          }
          return true;
      }
      if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
          return JSON.stringify(a) === JSON.stringify(b);
      }
      return false;
  };

  const handleUpdateRecord = (recordId: string, fieldId: string, value: any) => {
    setData((prev: GridData) => {
      const record = prev.records.find((r: any) => r.id === recordId);
      if (!record || isValueEqual(record[fieldId], value)) return prev;
      
      const newRecords = [...prev.records];
      const groupId = prev.cellLinks?.[`${recordId}-${fieldId}`];
      if (groupId) {
         const linkedPairs = Object.entries(prev.cellLinks || {}).filter(([k, g]) => g === groupId).map(([k]) => k.split('-')[0]);
         newRecords.forEach((rec, idx) => {
             if (linkedPairs.includes(rec.id)) {
                 newRecords[idx] = { ...newRecords[idx], [fieldId]: value };
             }
         });
      } else {
         const idx = newRecords.findIndex(r => r.id === recordId);
         if (idx >= 0) newRecords[idx] = { ...newRecords[idx], [fieldId]: value };
      }

      return {
        ...prev,
        records: newRecords
      };
    });
  };

  const handleUpdateRecordsBatch = (updates: { recordId: string, fieldId: string, value: any }[]) => {
    setData((prev: GridData) => {
      let hasChanges = false;
      const recordsToUpdate = new Map<string, any>();
      for (const update of updates) {
        const rec = prev.records.find((r: any) => r.id === update.recordId);
        if (rec && !isValueEqual(rec[update.fieldId], update.value)) {
            hasChanges = true;
            
            const groupId = prev.cellLinks?.[`${update.recordId}-${update.fieldId}`];
            if (groupId) {
                const linkedPairs = Object.entries(prev.cellLinks || {}).filter(([k, g]) => g === groupId).map(([k]) => k.split('-')[0]);
                linkedPairs.forEach(rid => {
                    if (!recordsToUpdate.has(rid)) {
                        recordsToUpdate.set(rid, { [update.fieldId]: update.value });
                    } else {
                        recordsToUpdate.get(rid)[update.fieldId] = update.value;
                    }
                });
            } else {
                if (!recordsToUpdate.has(update.recordId)) {
                    recordsToUpdate.set(update.recordId, { [update.fieldId]: update.value });
                } else {
                    recordsToUpdate.get(update.recordId)[update.fieldId] = update.value;
                }
            }
        }
      }
      if (!hasChanges) return prev;
      return {
        ...prev,
        records: prev.records.map((rec: any) => {
          if (recordsToUpdate.has(rec.id)) {
             return { ...rec, ...recordsToUpdate.get(rec.id) };
          }
          return rec;
        })
      };
    });
  };

  const handleAddRecord = () => {
    setData(prev => ({
      ...prev,
      records: [
        ...prev.records,
        { id: `rec_${Date.now()}` }
      ]
    }));
  };

  const handleInsertRecords = (anchorId: string, side: 'above' | 'below', count: number) => {
    const anchor = data.records.find(record => record.id === anchorId);
    if (!anchor) return;
    const rules = isFilterTempDisabled ? [] : filterConfig;
    const defaults = {
      ...getFilterInsertDefaults(data.fields, rules, resolveFieldValueForAI),
      ...getGroupInsertDefaults(data.fields, isGroupTempDisabled ? [] : groupConfig, anchor)
    };
    const newRecords = Array.from({ length: Math.max(1, Math.min(1000, Math.floor(count) || 1)) }, () => ({ ...structuredClone(defaults), id: `rec_${crypto.randomUUID()}` }));
    if (rules.length > 0) {
      setInsertSession(previous => ({ key: insertViewKey, ids: [...(previous.key === insertViewKey ? previous.ids : []), ...newRecords.map(record => record.id)] }));
    }
    setData(prev => {
      const records = insertRecordsAtAnchor(prev.records, anchorId, side, newRecords);
      return records === prev.records ? prev : { ...prev, records };
    });
  };

  const handlePasteRecordsBatch = (updates: { recordId: string, fieldId: string, value: any }[], newRecords: any[]) => {
    setData((prev: GridData) => {
      let records = [...prev.records, ...newRecords];
      const recordsToUpdate = new Map<string, any>();
      for (const update of updates) {
        const groupId = prev.cellLinks?.[`${update.recordId}-${update.fieldId}`];
        if (groupId) {
            const linkedPairs = Object.entries(prev.cellLinks || {}).filter(([k, g]) => g === groupId).map(([k]) => k.split('-')[0]);
            linkedPairs.forEach(rid => {
                if (!recordsToUpdate.has(rid)) {
                    recordsToUpdate.set(rid, { [update.fieldId]: update.value });
                } else {
                    recordsToUpdate.get(rid)[update.fieldId] = update.value;
                }
            });
        } else {
            if (!recordsToUpdate.has(update.recordId)) {
                recordsToUpdate.set(update.recordId, { [update.fieldId]: update.value });
            } else {
                recordsToUpdate.get(update.recordId)[update.fieldId] = update.value;
            }
        }
      }
      records = records.map(rec => {
        if (recordsToUpdate.has(rec.id)) {
            return { ...rec, ...recordsToUpdate.get(rec.id) };
        }
        return rec;
      });
      return { ...prev, records };
    });
  };

  const handleDeleteRecords = (recordIds: string[]) => {
    setData(prev => ({
      ...prev,
      records: prev.records.filter(rec => !recordIds.includes(rec.id))
    }));
  };

  const handleDuplicateField = (fieldId: string) => {
    setData((prev: any) => {
      if (!prev) return prev;
      const fieldIndex = prev.fields.findIndex((f: any) => f.id === fieldId);
      if (fieldIndex < 0) return prev;
      
      const fieldToCopy = prev.fields[fieldIndex];
      const existingNames = new Set(prev.fields.map((f: any) => f.name));
      let name = `${fieldToCopy.name} (${lang === 'en' ? 'Copy' : '副本'})`;
      let counter = 1;
      while (existingNames.has(name)) {
        name = `${fieldToCopy.name} (${lang === 'en' ? 'Copy' : '副本'} ${counter})`;
        counter++;
      }

      const newFieldId = `fld_${Date.now()}`;
      const newField = { ...fieldToCopy, id: newFieldId, name };
      
      const newFields = [...prev.fields];
      newFields.splice(fieldIndex + 1, 0, newField);

      let newCellLinks = prev.cellLinks ? { ...prev.cellLinks } : {};

      const newRecords = prev.records.map((record: any) => {
        let copiedValue = record[fieldId];
        if (typeof copiedValue === 'object' && copiedValue !== null) {
            copiedValue = JSON.parse(JSON.stringify(copiedValue));
        }
        
        if (prev.cellLinks && prev.cellLinks[`${record.id}-${fieldId}`]) {
            newCellLinks[`${record.id}-${newFieldId}`] = prev.cellLinks[`${record.id}-${fieldId}`];
        }

        return { ...record, [newFieldId]: copiedValue };
      });

      return {
        ...prev,
        fields: newFields,
        records: newRecords,
        cellLinks: newCellLinks
      };
    });
  };

  const handleAddField = () => {
    setData((prev: any) => {
      let name = 'New Field';
      let counter = 1;
      while (prev.fields.some((f: any) => f.name === name)) {
        name = `New Field ${counter}`;
        counter++;
      }
      return {
        ...prev,
        fields: [
          ...prev.fields,
          { id: `fld_${Date.now()}`, name, type: 'text', width: 150 }
        ]
      };
    });
  };

  const handleInsertField = (index: number, count: number = 1) => {
    setData((prev: any) => {
      const existingNames = new Set(prev.fields.map((f: any) => f.name));
      const getUniqueName = (base: string) => {
        let name = base;
        let c = 1;
        while (existingNames.has(name)) {
          name = `${base} ${c}`;
          c++;
        }
        existingNames.add(name);
        return name;
      };

      const newFields = Array.from({ length: count }).map((_, i) => ({ 
        id: `fld_${Date.now()}_${i}`, 
        name: getUniqueName(count > 1 ? `New Field ${i + 1}` : 'New Field'), 
        type: 'text', 
        width: 150 
      }));
      const fields = [...prev.fields];
      fields.splice(index, 0, ...newFields);
      return { ...prev, fields };
    });
  };

  const handleFreezeColumn = (fieldId: string | null) => {
    setData((prev: any) => ({
      ...prev,
      frozenColId: fieldId
    }));
  };

  const handleIndividualFreezeColumn = (fieldId: string) => {
    setData((prev: any) => {
      const ids = prev.individualFrozenColIds || [];
      const newIds = ids.includes(fieldId) 
        ? ids.filter((id: string) => id !== fieldId)
        : [...ids, fieldId];
      return {
        ...prev,
        individualFrozenColIds: newIds
      };
    });
  };

  const handleDeleteField = (fieldId: string) => {
    setData((prev: any) => ({
      ...prev,
      fields: prev.fields.filter((f: any) => f.id !== fieldId),
      records: prev.records.map((r: any) => {
        const newRecord = { ...r };
        delete newRecord[fieldId];
        return newRecord;
      })
    }));
  };

  const handleRenameField = (fieldId: string, rawName: string) => {
    setData(prev => {
      let name = rawName;
      let counter = 1;
      while (prev.fields.some(f => f.id !== fieldId && f.name === name)) {
        name = `${rawName} ${counter}`;
        counter++;
      }

      const field = prev.fields.find(f => f.id === fieldId);
      if (!field) return prev;
      const oldName = field.name;
      
      const updateTemplate = (tpl: string | undefined) => {
         if (!tpl) return tpl;
         // replace {oldName} with {name} globally
         return tpl.replace(new RegExp(`\\{${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}`, 'g'), `{${name}}`);
      };

      const newFields = prev.fields.map(f => {
         if (f.id === fieldId) {
            return { ...f, name };
         }
         // update prompts and templates using the old name
         let updated = { ...f };
         if (updated.prompt) {
            updated.prompt = updateTemplate(updated.prompt) as string;
         }
         if (updated.aiImageConfig) {
            updated.aiImageConfig = {
               ...updated.aiImageConfig,
               filenameTemplate: updateTemplate(updated.aiImageConfig.filenameTemplate),
               sourceImageTemplate: updateTemplate(updated.aiImageConfig.sourceImageTemplate),
               modelTemplate: updateTemplate(updated.aiImageConfig.modelTemplate),
            };
         }
         return updated;
      });

      return {
        ...prev,
        fields: newFields
      };
    });
  };

  const handleChangeFieldType = (fieldId: string, type: FieldType) => {
    setData(prev => {
      const field = prev.fields.find(f => f.id === fieldId);
      if (!field) return prev;
      
      let newFields = [...prev.fields];
      let newRecords = [...prev.records];
      let options = field.options || [];

      // Converting TO text from select
      if ((type === 'text' || type === 'aiText') && (field.type === 'singleSelect' || field.type === 'multiSelect')) {
         newRecords = newRecords.map(r => {
            const v = r[fieldId];
            return { ...r, [fieldId]: selectValueToText(v, options) };
         });
      } 
      // Converting TO select FROM text
      else if ((type === 'singleSelect' || type === 'multiSelect') && (field.type === 'text' || field.type === 'aiText' || field.type === 'url')) {
         // Rebuild the option list from the current text values. Existing options
         // are reused by name (stable id/color), but unused/orphaned tags disappear.
         const existingOptionsByName = new Map(options.map(option => [option.name.trim(), option]));
         const newOptions: typeof options = [];
         
         const getOrCreateOption = (val: string) => {
           const trimmed = val.trim();
           if (!trimmed) return null;
           let opt = newOptions.find(o => o.name === trimmed);
           if (!opt) {
             opt = existingOptionsByName.get(trimmed);
           }
           if (!opt) {
             const colors = ['bg-blue-100 text-blue-800', 'bg-green-100 text-green-800', 'bg-orange-100 text-orange-800', 'bg-red-100 text-red-800', 'bg-purple-100 text-purple-800', 'bg-yellow-100 text-yellow-800'];
             opt = { id: `opt_${Date.now()}_${Math.floor(Math.random()*1000000)}`, name: trimmed, color: colors[newOptions.length % colors.length] };
           }
           if (!newOptions.some(option => option.id === opt!.id)) {
             newOptions.push(opt);
           }
           return opt.id;
         };

         newRecords = newRecords.map(r => {
            const v = r[fieldId];
            const parts = parseSelectText(v, type === 'multiSelect');
            if (type === 'multiSelect') {
              return { ...r, [fieldId]: parts.map(getOrCreateOption).filter(Boolean) };
            }
            return { ...r, [fieldId]: parts[0] ? getOrCreateOption(parts[0]) : '' };
         });
         options = newOptions;

         newFields = newFields.map(f => f.id === fieldId ? { ...f, type, options } : f);
         return { ...prev, fields: newFields, records: newRecords };
      }

      newFields = newFields.map(f => f.id === fieldId ? { ...f, type } : f);
      return { ...prev, fields: newFields, records: newRecords };
    });
  };
  
  const handleReorderFields = (sourceId: string | string[], targetId: string) => {
    setData(prev => {
      const sourceIds = Array.isArray(sourceId) ? sourceId : [sourceId];
      if (sourceIds.includes(targetId)) return prev;

      const fieldsMap = new Map(prev.fields.map(f => [f.id, f]));
      const sourceFields = sourceIds.map(id => fieldsMap.get(id)!).filter(Boolean);
      
      let newFields = prev.fields.filter(f => !sourceIds.includes(f.id));
      const targetIndex = newFields.findIndex(f => f.id === targetId);
      
      if (targetIndex === -1) return prev;
      
      newFields.splice(targetIndex, 0, ...sourceFields);
      return { ...prev, fields: newFields };
    });
  };

  const handleReorderRecords = (sourceId: string, targetId: string) => {
    setData(prev => {
      const sourceIndex = prev.records.findIndex(r => r.id === sourceId);
      const targetIndex = prev.records.findIndex(r => r.id === targetId);
      if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return prev;
      
      const newRecords = [...prev.records];
      const [movedItem] = newRecords.splice(sourceIndex, 1);
      newRecords.splice(targetIndex, 0, movedItem);
      
      return { ...prev, records: newRecords };
    });
  };

  const handleExportJSON = () => {
    const validFieldIds = new Set(['id', ...data.fields.map((f: any) => f.id)]);
    const cleanRecords = data.records.map((r: any) => {
       const cleanR: any = {};
       for (const key in r) {
         if (validFieldIds.has(key)) {
           cleanR[key] = r[key];
         }
       }
       // Process formulas
       data.fields.forEach((f: any) => {
         if (f.type === 'formula') {
           cleanR[f.id] = computeFormulaValue(f, r, data.fields);
         }
       });
       return cleanR;
    });
    const cleanData = { ...data, records: cleanRecords };
    
    const jsonStr = JSON.stringify(cleanData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTableName}.json`;
    a.click();
    setShowExportMenu(false);
  };

  const handleImportJSON = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.onchange = (e: any) => {
      const file = e.target.files[0];
      if (file) {
        processJSONFile(file, true);
      }
    };
    input.click();
    setShowExportMenu(false);
  };

  const processJSONFile = (file: File, isDrop: boolean = false) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target?.result as string);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id && parsed[0].data) {
           // It's a full project
           if (isDrop) {
               if (window.confirm(lang === 'en' ? "This is a project file. Replace current workspace (OK) or append as new tables (Cancel)?" : "这是一个工程文件。选“确定”替换当前工作区，选“取消”将表格追加到当前工作区。")) {
                   setTablesInternal(parsed);
                   setActiveTableId(parsed[0].id);
                   setProjectName(file.name.replace(/\.aistudio\.json$/i, "").replace(/\.json$/i, ""));
                   setPastStates([]);
                   setFutureStates([]);
               } else {
                   const combined = appendProjectTables(tables, parsed);
                   setTables(combined);
                   setActiveTableId(combined[tables.length].id);
               }
           } else {
               setTablesInternal(parsed);
               setActiveTableId(parsed[0].id);
               setProjectName(file.name.replace(/\.aistudio\.json$/i, "").replace(/\.json$/i, ""));
               setPastStates([]);
               setFutureStates([]);
           }
        } else if (parsed.fields && parsed.records) {
           // It's a single table
          if (isDrop) {
            const newId = `table_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
            const cleanName = file.name.replace(/\.[^/.]+$/, "");
            setTables((prev: any[]) => [...prev, {
              id: newId,
              name: cleanName,
              data: parsed
            }]);
            setActiveTableId(newId);
          } else {
            setData(parsed);
          }
        } else {
          alert('Invalid format. Must contain fields and records or be a valid project array.');
        }
      } catch (err) {
        alert('Invalid JSON file');
      }
    };
    reader.readAsText(file);
  };

  const processCSVFile = (file: File, isDrop: boolean = false) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        if (results.data && results.data.length > 0) {
          const headers = results.meta.fields || Object.keys(results.data[0]);
          const newFields: any[] = headers.map(h => ({
            id: 'fld_' + Math.random().toString(36).substring(2, 9),
            name: h,
            type: 'text',
            width: 150
          }));
          const newRecords = results.data.map((row: any) => {
            const rec: any = { id: 'rec_' + Math.random().toString(36).substring(2, 9) };
            newFields.forEach(f => {
              rec[f.id] = row[f.name];
            });
            return rec;
          });
          const parsedData = { fields: newFields, records: newRecords };
          if (isDrop) {
            const newId = `table_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
            const cleanName = file.name.replace(/\.[^/.]+$/, "");
            setTables((prev: any[]) => [...prev, {
              id: newId,
              name: cleanName,
              data: parsedData
            }]);
            setActiveTableId(newId);
          } else {
            setData(parsedData);
          }
        }
      }
    });
  };

  const handleExportCSV = () => {
    const csvData = data.records.map(record => {
      const row: any = {};
      data.fields.forEach(f => {
        let val = record[f.id];
        if (f.type === 'formula') {
          val = computeFormulaValue(f, record, data.fields);
        } else if (f.type === 'attachment' || f.type === 'aiImage') {
          if (Array.isArray(val)) {
            val = val.map((a: any) => typeof a === 'string' ? a : a.url || a.name || '').join(',');
          } else if (typeof val === 'string') {
            val = val;
          } else {
            val = '';
          }
        } else if (f.type === 'multiSelect') {
          const ids = (val as string[]) || [];
          val = ids.map(id => f.options?.find(o => o.id === id)?.name || id).join(',');
        } else if (f.type === 'singleSelect') {
          val = f.options?.find(o => o.id === val)?.name || val || '';
        } else if (typeof val === 'object' && val !== null) {
          val = JSON.stringify(val);
        }
        row[f.name] = val || '';
      });
      return row;
    });
    const csv = Papa.unparse(csvData);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTableName}.csv`;
    a.click();
    setShowExportMenu(false);
  };

  const [lang, setLang] = useState<'en'|'zh'>('zh');
  const [isDraggingGlobalFile, setIsDraggingGlobalFile] = useState(false);

  const handleGlobalDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();

    // Prevent internal element drags from triggering global drops
    if (!e.dataTransfer.types.includes('Files')) {
      return;
    }

    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      const type = e.dataTransfer.items[0].type;
      if (isSupportedAttachmentDescriptor('', type)) {
        return; // do not show global overlay for media files
      }
    }
    setIsDraggingGlobalFile(true);
  };

  const handleGlobalDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingGlobalFile(false);
  };

  const handleGlobalDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingGlobalFile(false);
    
    // Prevent internal element drags from triggering global drops
    if (!e.dataTransfer.types.includes('Files')) {
      return;
    }
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.name.endsWith('.json') || file.name.endsWith('.aistudio.json')) {
        processJSONFile(file, true);
      } else if (file.name.endsWith('.csv')) {
        processCSVFile(file, true);
      }
    }
  };

  const handleImportCSV = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'text/csv';
    input.onchange = (e: any) => {
      const file = e.target.files[0];
      if (file) {
        processCSVFile(file, true);
      }
    };
    input.click();
  };

  const handleResizeCol = (fieldId: string, width: number) => {
    setData(prev => ({
      ...prev,
      fields: prev.fields.map(f => f.id === fieldId ? { ...f, width } : f)
    }));
  };
  
  const handleUpdateField = (fieldId: string, updates: Partial<import('./types').Field>) => {
    setData((prev: any) => ({
      ...prev,
      fields: prev.fields.map((f: any) => f.id === fieldId ? { ...f, ...updates } : f)
    }));
  };

  let displayRecords = [...data.records];
  
  if (filterConfig.length > 0 && !isFilterTempDisabled) {
    displayRecords = displayRecords.filter(record => {
      return insertedIds.has(record.id) || matchesViewFilters(record, data.fields, filterConfig, resolveFieldValueForAI);
    });
  }

  if (sortConfig) {
    const field = data.fields.find((f: any) => f.id === sortConfig.fieldId);
    if (field) {
      displayRecords.sort((a, b) => {
        let valA = a[sortConfig.fieldId];
        let valB = b[sortConfig.fieldId];
        if (typeof valA === 'string' && typeof valB === 'string') {
          return sortConfig.direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
        }
        if (typeof valA === 'number' && typeof valB === 'number') {
          return sortConfig.direction === 'asc' ? valA - valB : valB - valA;
        }
        if (!valA && valB) return sortConfig.direction === 'asc' ? -1 : 1;
        if (valA && !valB) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }
  }

  if (groupConfig.length > 0 && !isGroupTempDisabled) {
      displayRecords.sort((a, b) => {
          for (const grp of groupConfig) {
              let vA = a[grp.fieldId];
              let vB = b[grp.fieldId];
              
              if (vA == null) vA = '';
              if (vB == null) vB = '';
              
              let strA = typeof vA === 'object' ? JSON.stringify(vA) : String(vA);
              let strB = typeof vB === 'object' ? JSON.stringify(vB) : String(vB);

              if (strA < strB) return grp.direction === 'asc' ? -1 : 1;
              if (strA > strB) return grp.direction === 'asc' ? 1 : -1;
          }
          return 0; 
      });
  }

  const handleLocateJobCell = useCallback(({ tableId, recordId, fieldId }: { tableId: string; recordId: string; fieldId: string; }) => {
    const targetTable = tables.find(table => table.id === tableId);
    if (!targetTable) {
      window.alert('原表格不在当前工程中，可能已经被删除，或当前打开的不是原工程。');
      return;
    }
    const recordExists = targetTable.data.records.some(record => record.id === recordId);
    if (!recordExists) {
      window.alert('原记录已经不存在，无法定位。');
      return;
    }
    const fieldExists = targetTable.data.fields.some(field => field.id === fieldId);
    if (!fieldExists) {
      window.alert('原字段已经不存在，无法定位。');
      return;
    }
    setActiveTableId(tableId);
    setTables(previous => previous.map(table => table.id === tableId ? { ...table, activeViewMode: 'grid' } : table));
    setJobLocateRequest({
      requestId: Date.now(),
      tableId,
      recordId,
      fieldId
    });
  }, [tables, setActiveTableId, setTables]);

  const displayData = { ...data, records: displayRecords };
  
  const currentOssBucket = String(modelSettings?.oss?.bucket || '').trim();

  return (
    <div className="flex h-screen bg-gray-50 text-gray-900 font-sans overflow-hidden">
      {tableProjectMenu && createPortal(<>
        <div className="fixed inset-0 z-[100]" onClick={() => setTableProjectMenu(null)} onContextMenu={e => { e.preventDefault(); setTableProjectMenu(null); }} />
        <div role="menu" className="fixed z-[101] w-56 bg-white border border-gray-200 rounded-lg shadow-lg py-1 text-sm" style={{ left: Math.max(8, tableProjectMenu.x), top: Math.max(8, tableProjectMenu.y) }} onKeyDown={e => { if (e.key === 'Escape') setTableProjectMenu(null); }}>
          <div className="px-3 py-1 text-xs text-gray-400">{lang === 'en' ? 'Move to project' : '移入项目'}</div>
          <div className="max-h-40 overflow-y-auto">{projectFolders.map(folder => <button key={folder.id} role="menuitem" className="flex gap-2 w-full px-3 py-2 text-left hover:bg-gray-100" onClick={() => { runDirectoryAction('table.move_to_project', { tableId: tableProjectMenu.tableId, projectId: folder.id }); setTableProjectMenu(null); }}><Folder className="w-4 h-4 text-gray-500 shrink-0" /><span className="truncate">{folder.name}</span></button>)}</div>
          <button role="menuitem" className="w-full px-3 py-2 text-left hover:bg-gray-100" onClick={() => { runDirectoryAction('table.move_to_project', { tableId: tableProjectMenu.tableId, projectId: null }); setTableProjectMenu(null); }}>{lang === 'en' ? 'Move to root' : '移回根目录'}</button>
          <button role="menuitem" className="flex items-center gap-2 w-full px-3 py-2 text-left text-gray-700 border-t border-gray-100 hover:bg-gray-100" onClick={() => { setProjectDraft({ name: '', tableId: tableProjectMenu.tableId }); setTableProjectMenu(null); }}><Plus className="w-4 h-4 text-gray-500 shrink-0" />{lang === 'en' ? 'New project and move here' : '新建项目并移入'}</button>
        </div>
      </>, document.body)}
      {/* Sidebar Navigation */}
      <div className={`transition-all duration-300 ease-in-out flex flex-col shrink-0 flex-none overflow-hidden h-full z-10 bg-white border-r border-gray-200 shadow-[2px_0_10px_-3px_rgba(0,0,0,0.05)] ${sidebarCollapsed ? 'w-14 items-center' : 'w-60'}`}>
        <div className="h-14 w-full flex items-center px-4 border-b border-gray-200 shrink-0 select-none">
          {userSettings.username ? (
            <div 
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-sm font-bold shrink-0 shadow-sm"
              style={{ backgroundColor: getStringColor(userSettings.username) }}
              title={userSettings.username}
            >
              {userSettings.username.charAt(0).toUpperCase()}
            </div>
          ) : (
            <div className="w-8 h-8 rounded bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center text-white font-bold shrink-0">
               <Sparkles className="w-5 h-5" />
            </div>
          )}
          {!sidebarCollapsed && (
             <div className="ml-2 flex items-center group/proj overflow-hidden min-w-0 flex-1">
                 <input 
                   type="text" 
                   value={projectName} 
                   title={projectName}
                   onChange={(e) => setProjectName(e.target.value)} 
                   className="font-bold text-gray-800 tracking-tight whitespace-nowrap bg-transparent outline-none truncate hover:bg-gray-100 focus:bg-white focus:ring-1 focus:ring-blue-500 rounded px-1 -ml-1 transition-all w-full"
                 />
                 <Edit2 className="w-0 h-3.5 text-gray-400 opacity-0 group-hover/proj:w-3.5 group-hover/proj:ml-1 group-hover/proj:opacity-100 shrink-0 pointer-events-none" />
             </div>
          )}
        </div>
        <div className={`p-3 flex-1 overflow-y-auto select-none w-full ${sidebarCollapsed ? 'px-1 compact-sidebar-scroll' : 'hide-scrollbar'}`}>
          {!sidebarCollapsed ? (
             <>
                <div className="flex items-center justify-between px-2 mb-2 group/header">
                  <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (draggedTableId) runDirectoryAction('table.move_to_project', { tableId: draggedTableId, projectId: null }); setDraggedTableId(null); }}>Tables</span>
                  <button onClick={addProjectFolder} title={lang === 'en' ? 'New project folder' : '新建项目文件夹'} className="ml-auto p-1 text-gray-400 hover:text-blue-600"><Folder className="w-4 h-4" /></button>
                  <button onClick={() => handleAddTable()} className="text-gray-400 hover:text-blue-600 transition-colors p-1 rounded hover:bg-blue-50" title={lang === 'en' ? 'New table' : '新建子表'}>
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                {projectDraft && <div className="flex gap-1 mb-2 px-1">
                  <input autoFocus aria-label="Project name" className="min-w-0 w-full border rounded px-2 py-1 text-sm" placeholder={lang === 'en' ? 'Project name' : '项目名称'} value={projectDraft.name} onChange={e => setProjectDraft({ ...projectDraft, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') saveProjectFolder(); if (e.key === 'Escape') setProjectDraft(null); }} />
                  <button title="Save project" className="text-xs text-blue-600" onClick={saveProjectFolder}>{lang === 'en' ? 'Save' : '保存'}</button><button title="Cancel project edit" onClick={() => setProjectDraft(null)}><X className="w-4 h-4" /></button>
                </div>}
                <div className="relative space-y-0.5">
                  {draggedTableId && <div data-root-drop title={lang === 'en' ? 'Move to root' : '移回根目录'} className="absolute -top-1 left-0 right-0 h-3 z-20" onDragOver={e => { e.preventDefault(); e.stopPropagation(); setRootDropActive(true); }} onDragLeave={() => setRootDropActive(false)} onDrop={e => { e.preventDefault(); e.stopPropagation(); const source = dragSourceRef.current; if (source?.type === 'table') runDirectoryAction('table.move_to_project', { tableId: source.id, projectId: null, toIndex: 0 }); dragSourceRef.current = null; setDraggedTableId(null); setRootDropActive(false); }}><div className={`h-0.5 mt-1 ${rootDropActive ? 'bg-blue-500' : 'bg-transparent'}`} /></div>}
                  {[...projectFolders.flatMap(folder => [{ folder }, ...(collapsedProjects.has(folder.id) ? [] : tables.filter(table => table.projectId === folder.id).map(table => ({ table })))]), ...rootTables.map(table => ({ table }))].map((entry: any) => {
                    if (entry.folder) {
                      const folder = entry.folder;
                      return <div key={folder.id} draggable onDragStart={e => { e.stopPropagation(); dragSourceRef.current = { type: 'project', id: folder.id }; setDraggedTableId(null); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', folder.id); }} onDragEnd={() => { dragSourceRef.current = null;  }}
                        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
                        onDrop={e => { e.preventDefault(); e.stopPropagation();
                          if (dragSourceRef.current?.type === 'project') runDirectoryAction('project.reorder', { projectId: dragSourceRef.current.id, toIndex: projectFolders.findIndex(p => p.id === folder.id) });
                          else if (dragSourceRef.current?.type === 'table') runDirectoryAction('table.move_to_project', { tableId: dragSourceRef.current.id, projectId: folder.id });
                           setDraggedTableId(null);
                        }} className="group flex items-center gap-1 px-2 py-2 rounded hover:bg-gray-100 text-sm text-gray-700" data-project-id={folder.id}>
                        <button className="flex items-center gap-2 flex-1 min-w-0 text-left" onClick={() => setCollapsedProjects(prev => { const next = new Set(prev); next.has(folder.id) ? next.delete(folder.id) : next.add(folder.id); return next; })}>
                          <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${collapsedProjects.has(folder.id) ? '-rotate-90' : ''}`} />{collapsedProjects.has(folder.id) ? <Folder className="w-4 h-4 shrink-0 text-gray-500" /> : <FolderOpen className="w-4 h-4 shrink-0 text-gray-500" />}<span className="truncate" title={folder.name}>{folder.name}</span>
                        </button>
                        <button title={lang === 'en' ? 'New table' : '新建子表'} className="opacity-0 group-hover:opacity-100 p-1" onClick={() => { handleAddTable(folder.id); setCollapsedProjects(prev => { const next = new Set(prev); next.delete(folder.id); return next; }); }}><Plus className="w-3 h-3" /></button>
                        <button title="Rename project" className="opacity-0 group-hover:opacity-100 p-1" onClick={() => { setProjectDraft({ id: folder.id, name: folder.name }); }}><Edit2 className="w-3 h-3" /></button>
                        <button title="Delete project (keep tables)" className="opacity-0 group-hover:opacity-100 p-1" onClick={() => { if (window.confirm(lang === 'en' ? 'Remove folder and keep all tables?' : '删除项目文件夹？子表将保留并移回根目录。')) runDirectoryAction('project.delete', { projectId: folder.id }); }}><Trash2 className="w-3 h-3" /></button>
                      </div>;
                    }
                    const tbl = entry.table;
                    return <div key={tbl.id} onContextMenu={e => { e.preventDefault(); setTableProjectMenu({ tableId: tbl.id, x: Math.min(e.clientX, window.innerWidth - 232), y: Math.min(e.clientY, window.innerHeight - 260) }); }} className={tbl.projectId && projectFolders.some(p => p.id === tbl.projectId) ? 'ml-5' : ''}><TableNavItem
                      key={tbl.id}
                      tbl={tbl}
                      isActive={tbl.id === activeTableId}
                      onClick={() => { setActiveTableId(tbl.id); }}
                      onRename={(name) => handleRenameTable(tbl.id, name)}
                      onDelete={() => handleDeleteTable(tbl.id)}
                      onDuplicate={() => handleDuplicateTable(tbl.id)}
                      onIconChange={(icon) => handleIconChange(tbl.id, icon)}
                      isDragged={draggedTableId === tbl.id}
                      isDragOverTop={dragOverTableId === tbl.id && dragOverTablePosition === 'top'}
                      isDragOverBottom={dragOverTableId === tbl.id && dragOverTablePosition === 'bottom'}
                      onDragStart={(e) => {
                         e.stopPropagation();
                         dragSourceRef.current = { type: 'table', id: tbl.id };
                         setDraggedTableId(tbl.id);

                         e.dataTransfer.setData('text/plain', tbl.id);
                         e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (draggedTableId && draggedTableId !== tbl.id) {
                          setDragOverTableId(tbl.id);
                          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          const mid = rect.top + rect.height / 2;
                          setDragOverTablePosition(e.clientY < mid ? 'top' : 'bottom');
                        }
                      }}
                      onDragLeave={() => {
                         if (dragOverTableId === tbl.id) {
                            setDragOverTableId(null);
                            setDragOverTablePosition(null);
                         }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedTableId && draggedTableId !== tbl.id) {
                           const projectId = projectFolders.some(p => p.id === tbl.projectId) ? tbl.projectId : null;
                           const peers = tables.filter(t => t.id !== draggedTableId && (projectFolders.some(p => p.id === t.projectId) ? t.projectId : null) === projectId);
                           const toIndex = peers.findIndex(t => t.id === tbl.id) + (dragOverTablePosition === 'bottom' ? 1 : 0);
                           runDirectoryAction('table.move_to_project', { tableId: draggedTableId, projectId, toIndex });
                        }
                        dragSourceRef.current = null;
                        setRootDropActive(false);
                        setDraggedTableId(null);
                        setDragOverTableId(null);
                        setDragOverTablePosition(null);
                      }}
                      onDragEnd={() => {
                        dragSourceRef.current = null;
                        setRootDropActive(false);
                        setDraggedTableId(null);
                        setDragOverTableId(null);
                        setDragOverTablePosition(null);
                      }}
                    /></div>;
                  })}
                </div>
             </>
          ) : (
            <div className="flex flex-col items-center space-y-2">
               <button onClick={() => handleAddTable(sidebarProject?.id || null)} className="w-10 h-10 flex items-center justify-center text-gray-400 hover:text-blue-600 transition-colors rounded hover:bg-blue-50" title={lang === 'en' ? 'New table' : '新建子表'}>
                  <Plus className="w-5 h-5" />
               </button>
               {sidebarProject ? <button data-project-back title={sidebarProject.name + (lang === 'en' ? ' · Back to root' : ' · 返回根目录')} aria-label={sidebarProject.name + (lang === 'en' ? ' · Back to root' : ' · 返回根目录')} onClick={() => setSidebarProjectId(null)} className="w-10 h-10 flex items-center justify-center rounded text-gray-500 hover:bg-gray-100"><span className="relative w-6 h-6"><FolderOpen className="absolute bottom-0 left-0 w-5 h-5" /><CornerUpLeft className="absolute -top-1 -right-1 w-3 h-3 bg-white rounded-sm" /></span></button> : projectFolders.map(folder => <button key={folder.id} data-compact-project={folder.id} title={folder.name} onClick={() => setSidebarProjectId(folder.id)} className="w-10 h-10 flex items-center justify-center rounded text-gray-500 hover:bg-gray-100"><Folder className="w-5 h-5" /></button>)}
               {compactTables.map(tbl => (
                  <button 
                    data-compact-table={tbl.id}
                    key={tbl.id} 
                    title={tbl.name}
                    onClick={() => setActiveTableId(tbl.id)}
                    className={`w-10 h-10 flex items-center justify-center rounded transition-colors ${tbl.id === activeTableId ? 'bg-blue-100/80 text-blue-800' : 'text-gray-400 hover:bg-gray-200/50 hover:text-gray-900'}`}
                  >
                    {tbl.icon ? <span className="text-xl flex items-center justify-center -mt-px">{renderTableIconNode(tbl.icon, "w-5 h-5")}</span> : <GridIcon className="w-5 h-5" />}
                  </button>
               ))}
            </div>
          )}
        </div>
        
        {/* Footer */}
        <div className="p-3 border-t border-gray-200 flex flex-col space-y-2 shrink-0">
           <button 
             onClick={() => setLang(l => l === 'en' ? 'zh' : 'en')}
             className="flex items-center text-gray-500 hover:text-gray-900 transition-colors p-2 rounded hover:bg-gray-100"
             title={lang === 'en' ? "切换为中文" : "Switch to English"}
           >
             <div className="w-5 h-5 flex items-center justify-center font-bold text-xs">{lang === 'en' ? 'EN' : '中'}</div>
             {!sidebarCollapsed && <span className="ml-3 text-sm font-medium">{lang === 'en' ? 'English' : '简体中文'}</span>}
           </button>
           <button 
             onClick={() => setShowSettings(true)}
             className="flex items-center text-gray-500 hover:text-gray-900 transition-colors p-2 rounded hover:bg-gray-100"
             title="Settings"
           >
             <Settings className="w-5 h-5" />
             {!sidebarCollapsed && <span className="ml-3 text-sm font-medium">{lang === 'en' ? 'Settings' : '设置'}</span>}
           </button>
        </div>
      </div>

      {/* Main Content */}
      <div 
        className="flex-1 flex flex-col min-w-0 relative"
        onDrop={handleGlobalDrop}
        onDragOver={handleGlobalDragOver}
        onDragLeave={handleGlobalDragLeave}
      >
        {isDraggingGlobalFile && (
          <div className="absolute inset-0 z-50 bg-blue-50/90 border-4 border-dashed border-blue-400 flex flex-col items-center justify-center rounded-xl m-4 pointer-events-none">
            <Upload className="w-16 h-16 text-blue-500 mb-4" />
            <h2 className="text-2xl font-bold text-blue-700 mb-2">{lang === 'en' ? 'Drop JSON or CSV file to load' : '释放鼠标导入 JSON 或 CSV'}</h2>
            <p className="text-blue-600/80">{lang === 'en' ? 'Your current data will be replaced' : '当前数据将被替换'}</p>
          </div>
        )}
        
        {/* Top Header */}
        <header className="h-14 flex items-center justify-between px-4 border-b border-gray-200 shrink-0 bg-white">
          <div className="flex items-center space-x-3">
            <button 
               className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-md transition-colors"
               onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
               title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
               {sidebarCollapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
            </button>
            <div className="w-px h-5 bg-gray-200"></div>

            <div className="relative">
              <div 
                className="flex items-center text-lg font-bold text-gray-800 tracking-tight cursor-pointer hover:bg-gray-100 px-2 py-1 rounded transition-colors group"
                onClick={() => { if (!headerRename) setShowTableMenu(!showTableMenu); }}
                onDoubleClick={() => {
                  setShowTableMenu(false);
                  if (activeTableId) setHeaderRename({ id: activeTableId, name: activeTableName });
                }}
              >
                 {activeProject && <span data-project-breadcrumb title={activeProject.name} className="flex items-center gap-1.5 mr-2 min-w-0 text-sm font-normal text-gray-500"><span className="truncate max-w-[160px]">{activeProject.name}</span><span className="text-gray-400">›</span></span>}
                 {tables[activeTableIndex]?.icon && <span className="mr-2 text-[22px] leading-none flex items-center text-gray-500">{renderTableIconNode(tables[activeTableIndex].icon, "w-5 h-5")}</span>}
                 {headerRename && headerRename.id === activeTableId ? <input
                   autoFocus
                   aria-label="子表名称"
                   className="min-w-0 bg-white border border-blue-400 rounded px-1 outline-none font-bold"
                   value={headerRename.name}
                   onFocus={e => e.currentTarget.select()}
                   onClick={e => e.stopPropagation()}
                   onDoubleClick={e => e.stopPropagation()}
                   onChange={e => setHeaderRename({ ...headerRename, name: e.target.value })}
                   onBlur={() => {
                     if (headerRename.name.trim()) handleRenameTable(headerRename.id, headerRename.name.trim());
                     setHeaderRename(null);
                   }}
                   onKeyDown={e => {
                     e.stopPropagation();
                     if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                     if (e.key === 'Escape') { e.preventDefault(); setHeaderRename(null); }
                   }}
                 /> : activeTableName}
                 <ChevronDown className="w-4 h-4 ml-1 text-gray-400 opacity-50 group-hover:opacity-100 transition-opacity" />
              </div>
              {showTableMenu && (
                <div className="absolute top-full left-0 mt-1 w-56 max-w-[calc(100vw-24px)] max-h-[calc(100vh-140px)] overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-[0_4px_20px_rgba(0,0,0,0.1)] py-1 z-50" onScroll={() => setHoverProjectMenu(null)} onMouseLeave={e => { const next = e.relatedTarget as HTMLElement; if (!next?.closest?.('[data-project-submenu]')) setHoverProjectMenu(null); }}>
                  {projectFolders.map(folder => <button key={folder.id} className="w-full flex items-center gap-2 px-4 py-2 text-sm text-gray-700 hover:bg-gray-100" onMouseEnter={e => { const rect = e.currentTarget.getBoundingClientRect(); setHoverProjectMenu({ id: folder.id, top: Math.max(8, Math.min(rect.top, window.innerHeight - 260)), left: rect.right + 224 < window.innerWidth ? rect.right : Math.max(8, rect.left - 224) }); }} onFocus={e => { const rect = e.currentTarget.getBoundingClientRect(); setHoverProjectMenu({ id: folder.id, top: Math.max(8, Math.min(rect.top, window.innerHeight - 260)), left: rect.right + 224 < window.innerWidth ? rect.right : Math.max(8, rect.left - 224) }); }}>{hoverProjectMenu?.id === folder.id ? <FolderOpen className="w-4 h-4 text-gray-500 shrink-0" /> : <Folder className="w-4 h-4 text-gray-500 shrink-0" />}<span className="truncate flex-1 text-left">{folder.name}</span><span>›</span></button>)}
                  {rootTables.map(tbl => (
                    <button 
                      key={tbl.id}
                      onClick={() => { setActiveTableId(tbl.id); setShowTableMenu(false); }}
                      title={tbl.name}
                      className={`w-full min-w-0 flex items-center text-left px-4 py-2 text-sm transition-colors ${tbl.id === activeTableId ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700 hover:bg-gray-100'}`}
                    >
                      {tbl.icon ? <span className="mr-2.5 text-base leading-none -mt-px w-4 shrink-0 text-center flex justify-center">{renderTableIconNode(tbl.icon, "w-4 h-4")}</span> : <GridIcon className="w-4 h-4 shrink-0 mr-2.5 opacity-60" />}
                      <span className="min-w-0 flex-1 truncate">{tbl.name}</span>
                    </button>
                  ))}
                  <div className="border-t border-gray-100 my-1"></div>
                  <button 
                    onClick={() => { handleAddTable(); setShowTableMenu(false); }}
                    className="w-full flex items-center px-4 py-2 text-sm text-blue-600 hover:bg-blue-50 font-medium transition-colors"
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    {lang === 'en' ? 'New table' : '新建子表'}
                  </button>
                </div>
              )}
              {showTableMenu && hoverProjectMenu && <div data-project-submenu className="fixed w-56 max-w-[calc(100vw-16px)] overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-[60]" style={{ top: hoverProjectMenu.top, left: hoverProjectMenu.left, maxHeight: `calc(100vh - ${hoverProjectMenu.top + 8}px)` }} onMouseLeave={() => setHoverProjectMenu(null)}>
                {tables.filter(t => t.projectId === hoverProjectMenu.id).map(tbl => <button key={tbl.id} title={tbl.name} onClick={() => { setActiveTableId(tbl.id); setShowTableMenu(false); }} className={`w-full flex items-center gap-2 px-4 py-2 text-sm text-left hover:bg-gray-100 ${tbl.id === activeTableId ? 'text-blue-600 bg-blue-50' : 'text-gray-700'}`}><span className="shrink-0">{tbl.icon ? renderTableIconNode(tbl.icon, 'w-4 h-4') : <GridIcon className="w-4 h-4" />}</span><span className="truncate">{tbl.name}</span></button>)}
                <button className="w-full px-4 py-2 text-sm text-left text-blue-600 border-t border-gray-100 hover:bg-gray-50" onClick={() => { handleAddTable(hoverProjectMenu.id); setShowTableMenu(false); }}>{lang === 'en' ? '+ New table' : '+ 新建子表'}</button>
                {!tables.some(t => t.projectId === hoverProjectMenu.id) && <div className="px-4 py-2 text-xs text-gray-400">{lang === 'en' ? 'Empty project' : '暂无子表'}</div>}
              </div>}
            </div>
            
            <div className="w-px h-5 bg-gray-200 mx-1"></div>
            <div className="flex items-center space-x-1">
              <button 
                className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-md transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
                onClick={undo} disabled={pastStates.length === 0} title="Undo"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button 
                className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-md transition-colors disabled:opacity-30 disabled:hover:bg-transparent"
                onClick={redo} disabled={futureStates.length === 0} title="Redo"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex items-center space-x-2 text-sm text-gray-600">
             <div 
               className="flex items-center justify-center space-x-1.5 px-3 h-8 rounded-md transition-colors font-medium border border-gray-200 hover:bg-gray-50 cursor-pointer"
               onClick={handleNewProject}
             >
               <Plus className="w-4 h-4 text-gray-500" />
               <span>{lang === 'en' ? 'New Project' : '新建工程'}</span>
             </div>

             <div className="flex bg-white rounded-md border border-gray-200 cursor-pointer">
               <div 
                 className="flex items-center justify-center space-x-1.5 px-3 h-8 transition-colors font-medium hover:bg-gray-50"
                 onClick={handleOpenProject}
               >
                 <FolderOpen className="w-4 h-4 text-gray-500" />
                 <span>{lang === 'en' ? 'Open Project' : '打开工程'}</span>
               </div>
               <div className="relative border-l border-gray-200">
                 <div
                   className="flex items-center justify-center px-1.5 h-8 transition-colors hover:bg-gray-50"
                   onClick={(e) => { e.stopPropagation(); setShowRecentMenu(!showRecentMenu); setShowLoadMenu(false); setShowShareMenu(false); setShowSaveMenu(false); setShowTableMenu(false); }}
                   title={lang === 'en' ? 'Recent Projects' : '最近打开'}
                 >
                   <ChevronDown className="w-3 h-3 text-gray-500" />
                 </div>
                 {showRecentMenu && (
                    <>
                    <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setShowRecentMenu(false); }}></div>
                    <div className="absolute top-full left-0 mt-1 w-48 bg-white border border-gray-200 rounded-lg shadow-lg z-50 py-1 max-h-64 overflow-y-auto" style={{ zIndex: 999999 }}>
                        {recentProjects.length === 0 ? (
                           <div className="px-3 py-2 text-xs text-gray-400">
                               {lang === 'en' ? 'No recent projects' : '暂无最近打开'}
                           </div>
                        ) : recentProjects.map((p, i) => (
                           <div 
                             key={i}
                             className="px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 cursor-pointer truncate"
                             onClick={() => handleOpenRecentProject(p)}
                             title={p.path || p.name}
                           >
                             {p.name}
                           </div>
                        ))}
                    </div>
                    </>
                 )}
               </div>
             </div>

             <div className="relative">
                <div 
                  className="flex items-center justify-center space-x-1.5 px-3 h-8 rounded-md transition-colors font-medium border border-gray-200 hover:bg-gray-50 cursor-pointer"
                  onClick={() => { setShowLoadMenu(!showLoadMenu); setShowShareMenu(false); setShowSaveMenu(false); }}
                >
                  <Upload className="w-4 h-4 text-gray-500" />
                  <span>{lang === 'en' ? 'Import' : '导入'}</span>
                  <ChevronDown className="w-4 h-4 ml-1 opacity-50" />
                </div>
                {showLoadMenu && (
                  <div className="absolute top-full right-0 pt-1 w-48 z-50">
                    <div className="fixed inset-0 z-40" onClick={() => setShowLoadMenu(false)}></div>
                    <div className="bg-white border border-gray-200 rounded-lg shadow-lg py-1 relative z-50">
                      <button onClick={() => { handleImportJSON(); setShowLoadMenu(false); }} className="w-full flex items-center px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
                         <FileJson className="w-4 h-4 mr-2" /> {lang === 'en' ? 'Import JSON' : '导入 JSON'}
                      </button>
                      <button onClick={() => { handleImportCSV(); setShowLoadMenu(false); }} className="w-full flex items-center px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
                         <Upload className="w-4 h-4 mr-2" /> {lang === 'en' ? 'Import CSV' : '导入 CSV'}
                      </button>
                    </div>
                  </div>
                )}
             </div>

             <div className="flex items-stretch relative h-8">
                 <div 
                   className="flex items-center justify-center space-x-1.5 px-3 h-full rounded-l-md transition-colors font-medium border border-gray-200 hover:bg-gray-50 cursor-pointer text-blue-600 bg-blue-50/50"
                   onClick={() => saveProjectToDisk(false)}
                 >
                   <Save className="w-4 h-4 text-blue-600" />
                   <span>{lang === 'en' ? 'Save' : '保存'}</span>
                 </div>
                 <div 
                   className="flex items-center justify-center px-2 h-full rounded-r-md transition-colors font-medium border-t border-b border-r border-gray-200 hover:bg-gray-50 cursor-pointer text-blue-600 bg-blue-50/50 -ml-px"
                   onClick={() => { setShowSaveMenu(!showSaveMenu); setShowLoadMenu(false); setShowShareMenu(false); }}
                 >
                   <ChevronDown className="w-4 h-4" />
                 </div>
                 {showSaveMenu && (
                   <div className="absolute top-full right-0 pt-1 w-48 z-50 text-gray-800">
                     <div className="fixed inset-0 z-40" onClick={() => setShowSaveMenu(false)}></div>
                     <div className="bg-white border border-gray-200 rounded-lg shadow-lg py-1 relative z-50">
                       <button onClick={() => { saveProjectToDisk(true); setShowSaveMenu(false); }} className="w-full flex items-center px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
                         <Save className="w-4 h-4 mr-2" /> {lang === 'en' ? 'Save As...' : '另存为...'}
                       </button>
                     </div>
                   </div>
                 )}
             </div>

             <button 
                onClick={() => setShowJobCenter(true)} 
                className="flex items-center justify-center space-x-1.5 px-3 h-8 rounded-md transition-colors font-medium border border-gray-200 hover:bg-gray-50 text-gray-700 cursor-pointer"
             >
                <Activity className="w-4 h-4 text-blue-500" />
                <span>Jobs</span>
             </button>
             <div className="relative">
                <div
                  className="flex items-center justify-center space-x-1.5 px-3 h-8 rounded-md transition-colors font-medium border border-gray-200 hover:bg-gray-50 cursor-pointer"
                  onClick={() => { setShowShareMenu(!showShareMenu); setShowLoadMenu(false); setShowSaveMenu(false); }}
                >
                  <Share2 className="w-4 h-4 text-gray-500" />
                  <span>{lang === 'en' ? 'Share' : '分享'}</span>
                  <ChevronDown className="w-4 h-4 ml-1 opacity-50" />
                </div>
                {showShareMenu && (
                  <div className="absolute top-full right-0 pt-1 w-48 z-50 text-gray-800">
                    <div className="fixed inset-0 z-40" onClick={() => setShowShareMenu(false)}></div>
                    <div className="bg-white border border-gray-200 rounded-lg shadow-lg py-1 relative z-50">
                      <button onClick={() => { handleExportJSON(); setShowShareMenu(false); }} className="w-full flex items-center px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
                       <FileJson className="w-4 h-4 mr-2" /> {lang === 'en' ? 'Export JSON' : '导出 JSON'}
                    </button>
                    <button onClick={() => { handleExportCSV(); setShowShareMenu(false); }} className="w-full flex items-center px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">
                       <Download className="w-4 h-4 mr-2" /> {lang === 'en' ? 'Export CSV' : '导出 CSV'}
                    </button>
                  </div>
                </div>
                )}
             </div>
          </div>
        </header>

        {/* Toolbar */}
        <div className="h-[46px] flex items-center justify-between px-4 border-b border-gray-200 shrink-0 bg-white">
          <div className="flex items-center space-x-1 text-sm text-gray-600">
             <div className="relative group/viewmode">
                <ToolbarButton 
                   icon={activeViewMode === 'grid' ? <GridIcon className="w-4 h-4 text-blue-600"/> : <ImageIcon className="w-4 h-4 text-blue-600"/> } 
                   label={activeViewMode === 'grid' ? (lang === 'en' ? "Main Grid" : "默认视图") : (lang === 'en' ? "Image Review" : "图片审阅")} 
                   active 
                   onClick={() => setActiveViewMode(activeViewMode === 'grid' ? 'gallery' : 'grid')}
                />
                <div className="absolute top-full left-0 pt-1 z-50 opacity-0 pointer-events-none group-hover/viewmode:opacity-100 group-hover/viewmode:pointer-events-auto transition-opacity min-w-[140px]">
                   <div className="bg-white border border-gray-200 rounded-lg shadow-lg py-1">
                       <button className="w-full flex items-center px-4 py-2 text-sm hover:bg-gray-100" onClick={() => setActiveViewMode('grid')}>
                          <GridIcon className="w-4 h-4 mr-2 text-gray-500" />
                          {lang === 'en' ? 'Main Grid' : '默认视图'}
                       </button>
                       <button className="w-full flex items-center px-4 py-2 text-sm hover:bg-gray-100" onClick={() => setActiveViewMode('gallery')}>
                          <ImageIcon className="w-4 h-4 mr-2 text-gray-500" />
                          {lang === 'en' ? 'Image Review' : '图片审阅'}
                       </button>
                   </div>
                </div>
             </div>
             <div className="w-px h-3.5 bg-gray-300 mx-1.5" />
             <div className="relative">
               <ToolbarButton 
                 icon={<EyeOff className="w-4 h-4"/>} 
                 label={lang === 'en' ? "Hide fields" : "隐藏字段"} 
                 onClick={() => setShowHideFieldsMenu(!showHideFieldsMenu)} 
               />
               {showHideFieldsMenu && (
                 <div className="absolute top-full left-0 mt-1 w-64 bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-50 max-h-96 overflow-y-auto">
                    <div className="fixed inset-0 z-40" onClick={() => setShowHideFieldsMenu(false)}></div>
                    <div className="relative z-50 py-1">
                      {data.fields.map((field: any) => (
                         <div 
                           key={field.id} 
                           className="flex items-center justify-between px-4 py-2 hover:bg-gray-50 cursor-pointer"
                           onClick={() => {
                             handleUpdateField(field.id, { hidden: !field.hidden });
                           }}
                         >
                           <span className="text-sm text-gray-700">{field.name}</span>
                           <div className="text-gray-400 hover:text-gray-600 transition-colors">
                              {field.hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                           </div>
                         </div>
                      ))}
                    </div>
                 </div>
               )}
             </div>
             <div className="relative">
               <button 
                 className={`flex items-center space-x-1 hover:bg-gray-100 px-2 py-1.5 rounded transition-colors ${filterConfig.length > 0 && !isFilterTempDisabled ? 'bg-blue-50 text-blue-700' : ''}`}
                 onClick={() => setShowGlobalFilterMenu(!showGlobalFilterMenu)}
               >
                 <Filter className={`w-4 h-4 ${filterConfig.length > 0 && !isFilterTempDisabled ? 'text-blue-600' : 'text-gray-500'}`} />
                 <span>{lang === 'en' ? "Filter" : "筛选"}</span>
               </button>
               {showGlobalFilterMenu && (
                 <div className="absolute top-full left-0 mt-1 w-[400px] bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-50">
                    <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setShowGlobalFilterMenu(false); }}></div>
                    <div className="relative z-50">
                    <div className="px-3 py-2 text-sm font-medium border-b border-gray-100 flex justify-between items-center">
                         <span>{lang === 'en' ? 'Filter conditions' : '设置筛选条件'}</span>
                         <div className="flex items-center gap-1">
                            <button 
                                title={isFilterTempDisabled || filterConfig.length === 0 ? (lang === 'en' ? 'Enable Filters' : '启用筛选') : (lang === 'en' ? 'Disable Filters' : '停用筛选')}
                                className={`p-1 rounded hover:bg-gray-100 transition-colors ${isFilterTempDisabled || filterConfig.length === 0 ? 'text-gray-400' : 'text-blue-600'}`}
                                onClick={() => {
                                    if (filterConfig.length > 0) setIsFilterTempDisabled(!isFilterTempDisabled);
                                }}
                            >
                                {isFilterTempDisabled || filterConfig.length === 0 ? <EyeOff className="w-[14px] h-[14px]" /> : <Eye className="w-[14px] h-[14px]" />}
                            </button>
                        </div>
                    </div>
                    <div className="p-2 space-y-2">
                       {filterConfig.map((rule: any, i: number) => (
                           <GlobalFilterRule 
                               key={rule.id}
                               rule={rule}
                               index={i}
                               data={data}
                               lang={lang}
                               updateRule={(idx, newRule) => {
                                   const newConf = [...filterConfig];
                                   newConf[idx] = newRule;
                                   setFilterConfig(newConf);
                               }}
                               removeRule={(idx) => {
                                   setFilterConfig(filterConfig.filter((_: any, idx2: number) => idx2 !== idx));
                               }}
                           />
                        ))}
                       <button 
                         className="text-sm px-2 py-1 text-blue-600 hover:bg-blue-50 flex items-center rounded w-full"
                         onClick={() => {
                             const usedFields = new Set(filterConfig.map((r: any) => r.fieldId));
                             const unassigned = data.fields.find((f: any) => !usedFields.has(f.id));
                             if (unassigned || data.fields.length > 0) {
                                 const newRule = { 
                                     id: Math.random().toString(36).substr(2, 9), 
                                     fieldId: unassigned ? unassigned.id : data.fields[0].id, 
                                     operator: 'contains', 
                                     value: '' 
                                 };
                                 setFilterConfig([...filterConfig, newRule]);
                             }
                         }}
                       >
                         <Plus className="w-4 h-4 mr-1" /> {lang === 'en' ? 'Add filter' : '添加筛选条件'}
                       </button>
                    </div>
                    </div>
                 </div>
               )}
             </div>
             <div className="relative">
               <button 
                 className={`flex items-center space-x-1 hover:bg-gray-100 px-2 py-1.5 rounded transition-colors ${groupConfig.length > 0 && !isGroupTempDisabled ? 'bg-blue-50 text-blue-700' : ''}`}
                 onClick={() => setShowGroupMenu(!showGroupMenu)}
               >
                 <LayoutTemplate className={`w-4 h-4 ${groupConfig.length > 0 && !isGroupTempDisabled ? 'text-blue-600' : 'text-gray-500'}`} />
                 <span>{lang === 'en' ? "Group" : "分组"}</span>
               </button>
               {showGroupMenu && (
                 <div className="absolute top-full left-0 mt-1 w-[320px] bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-50">
                    <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setShowGroupMenu(false); }}></div>
                    <div className="relative z-50">
                    <div className="px-3 py-2 text-sm font-medium border-b border-gray-100 flex justify-between items-center">
                        <span>{lang === 'en' ? 'Group by fields' : '分组条件'}</span>
                        <div className="flex items-center gap-1">
                            <button 
                                title={lang === 'en' ? 'Expand All' : '全部展开'}
                                className="p-1 text-gray-400 hover:text-blue-600 rounded hover:bg-gray-100 transition-colors flex items-center justify-center"
                                onClick={() => setFoldedGroups([])}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>
                            </button>
                            <button 
                                title={lang === 'en' ? 'Collapse All' : '全部折叠'}
                                className="p-1 text-gray-400 hover:text-blue-600 rounded hover:bg-gray-100 transition-colors flex items-center justify-center"
                                onClick={() => {
                                    const keys = new Set<string>();
                                    if (activeViewMode === 'gallery') {
                                        data.records.forEach((record: any) => {
                                            let key = '';
                                            groupConfig.forEach((g: any) => {
                                                const val = record[g.fieldId];
                                                key += g.fieldId + ':' + JSON.stringify(val) + '|';
                                            });
                                            keys.add(key);
                                        });
                                    } else {
                                        data.records.forEach((record: any) => {
                                            if (groupConfig.length > 0) {
                                                const g = groupConfig[0];
                                                const val = record[g.fieldId];
                                                const key = g.fieldId + ':' + JSON.stringify(val) + '|';
                                                keys.add(key);
                                            }
                                        });
                                    }
                                    setFoldedGroups(Array.from(keys));
                                }}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m7 21 5-5 5 5"/><path d="m7 3 5 5 5-5"/></svg>
                            </button>
                            <div className="w-px h-3 bg-gray-300 mx-1"></div>
                            <button 
                                title={isGroupTempDisabled ? (lang === 'en' ? 'Enable Grouping' : '启用分组') : (lang === 'en' ? 'Disable Grouping' : '停用分组')}
                                className={`p-1 rounded hover:bg-gray-100 transition-colors ${isGroupTempDisabled ? 'text-gray-400' : 'text-blue-600'}`}
                                onClick={() => setIsGroupTempDisabled(!isGroupTempDisabled)}
                            >
                                {isGroupTempDisabled ? <EyeOff className="w-[14px] h-[14px]" /> : <Eye className="w-[14px] h-[14px]" />}
                            </button>
                        </div>
                    </div>
                    <div className="p-2 space-y-2">
                       {groupConfig.map((grp, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <select 
                              className="flex-1 text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                              value={grp.fieldId}
                              onChange={(e) => {
                                const newConf = [...groupConfig];
                                newConf[i].fieldId = e.target.value;
                                setGroupConfig(newConf);
                              }}
                            >
                              {data.fields.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                            </select>
                            <select 
                              className="text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                              value={grp.direction}
                              onChange={(e) => {
                                const newConf = [...groupConfig];
                                newConf[i].direction = e.target.value as 'asc'|'desc';
                                setGroupConfig(newConf);
                              }}
                            >
                              <option value="asc">{lang === 'en' ? 'Ascending' : '升序'}</option>
                              <option value="desc">{lang === 'en' ? 'Descending' : '降序'}</option>
                            </select>
                            <button className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-red-500" onClick={() => {
                              setGroupConfig(groupConfig.filter((_, idx) => idx !== i));
                            }}>
                              <Trash2 className="w-4 h-4"/>
                            </button>
                          </div>
                       ))}
                       {groupConfig.length < data.fields.length && (
                         <button 
                           className="text-sm px-2 py-1 text-blue-600 hover:bg-blue-50 flex items-center rounded w-full"
                           onClick={() => setGroupConfig([...groupConfig, { fieldId: data.fields[0].id, direction: 'asc' }])}
                         >
                           <Plus className="w-4 h-4 mr-1" /> {lang === 'en' ? 'Add group' : '添加分组'}
                         </button>
                       )}
                    </div>
                    </div>
                 </div>
               )}
             </div>
             <div className="relative">
               <button 
                 className={`flex items-center space-x-1 hover:bg-gray-100 px-2 py-1.5 rounded transition-colors ${sortConfig ? 'bg-blue-50 text-blue-700' : ''}`}
                 onClick={() => setShowGlobalSortMenu(!showGlobalSortMenu)}
               >
                 <ArrowDownUp className={`w-4 h-4 ${sortConfig ? 'text-blue-600' : 'text-gray-500'}`} />
                 <span>{lang === 'en' ? "Sort" : "排序"}</span>
               </button>
               {showGlobalSortMenu && (
                 <div className="absolute top-full left-0 mt-1 w-[320px] bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-50">
                    <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); setShowGlobalSortMenu(false); }}></div>
                    <div className="relative z-50">
                    <div className="px-3 py-2 text-sm font-medium border-b border-gray-100">{lang === 'en' ? 'Sort' : '排序'}</div>
                    <div className="p-2 space-y-2">
                       {sortConfig ? (
                          <div className="flex items-center gap-2">
                            <select 
                              className="flex-1 text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                              value={sortConfig.fieldId}
                              onChange={(e) => {
                                setSortConfig({ ...sortConfig, fieldId: e.target.value });
                              }}
                            >
                              {data.fields.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                            </select>
                            <select 
                              className="text-sm border border-gray-300 rounded p-1 outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                              value={sortConfig.direction}
                              onChange={(e) => {
                                setSortConfig({ ...sortConfig, direction: e.target.value as 'asc'|'desc' });
                              }}
                            >
                              <option value="asc">{lang === 'en' ? 'Ascending' : '升序'}</option>
                              <option value="desc">{lang === 'en' ? 'Descending' : '降序'}</option>
                            </select>
                            <button className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-red-500" onClick={() => {
                              setSortConfig(null);
                            }}>
                              <Trash2 className="w-4 h-4"/>
                            </button>
                          </div>
                       ) : (
                         <button 
                           className="text-sm px-2 py-1 text-blue-600 hover:bg-blue-50 flex items-center rounded w-full"
                           onClick={() => {
                               setSortConfig({ fieldId: data.fields[0].id, direction: 'asc' });
                           }}
                         >
                           <Plus className="w-4 h-4 mr-1" /> {lang === 'en' ? 'Add sort' : '添加排序'}
                         </button>
                       )}
                    </div>
                    </div>
                 </div>
               )}
             </div>
             <div className="relative">
               <button 
                 className="flex items-center space-x-1 hover:bg-gray-100 px-2 py-1.5 rounded transition-colors"
                 onClick={() => setShowRowHeightMenu(!showRowHeightMenu)}
               >
                 <AlignJustify className="w-4 h-4 text-gray-500" />
                 <span>{lang === 'en' ? "Height" : "行高"}</span>
               </button>
               {showRowHeightMenu && (
                 <div className="absolute top-full left-0 mt-1 w-32 bg-white border border-gray-200 rounded-lg shadow-lg py-1 z-50">
                   <button onClick={() => { setRowHeight('short'); setShowRowHeightMenu(false); }} className="w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100">{lang === 'en' ? "Short" : "紧凑"}</button>
                   <button onClick={() => { setRowHeight('medium'); setShowRowHeightMenu(false); }} className="w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100">{lang === 'en' ? "Medium" : "中等"}</button>
                   <button onClick={() => { setRowHeight('tall'); setShowRowHeightMenu(false); }} className="w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100">{lang === 'en' ? "Tall" : "宽松"}</button>
                   <button onClick={() => { setRowHeight('extra'); setShowRowHeightMenu(false); }} className="w-full text-left px-3 py-1.5 text-sm hover:bg-gray-100">{lang === 'en' ? "Extra Tall" : "极宽"}</button>
                 </div>
               )}
             </div>
          </div>
          <div className="flex items-center space-x-2">
            <button 
              className={`text-gray-400 hover:text-gray-600 p-1.5 rounded hover:bg-gray-100 ${showSearch ? 'bg-gray-100 text-gray-800' : ''}`}
              onClick={() => {
                setShowSearch(!showSearch);
                if (!showSearch) setTimeout(() => searchInputRef.current?.focus(), 50);
              }}
            >
              <Search className="w-4 h-4" />
            </button>
            {activeViewMode === 'grid' && <button
              onClick={refreshTableThumbnails}
              disabled={refreshingThumbnails}
              aria-label={lang === 'en' ? 'Refresh visible media thumbnails' : '刷新可视区域媒体缩略图'}
              title={lang === 'en' ? 'Refresh visible media thumbnails' : '刷新可视区域媒体缩略图'}
              className="text-gray-400 hover:text-gray-600 p-1.5 rounded hover:bg-gray-100 disabled:opacity-50"
            ><RefreshCw className={`w-4 h-4 ${refreshingThumbnails ? 'animate-spin motion-reduce:animate-none' : ''}`} /></button>}
            <div className="flex items-center space-x-2">
               <button 
                 onClick={handleAddRecord}
                 className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-md transition-colors"
                 title={lang === 'en' ? "Add Row" : "添加行"}
               >
                 <Plus className="w-5 h-5" />
               </button>
            </div>
          </div>
        </div>

        {/* Grid Area */}
        <div ref={thumbnailViewportRef} className="flex-1 flex flex-col min-h-0 relative bg-white overflow-hidden">
          {showSearch && (
            <div className="absolute top-4 right-4 z-50 bg-white shadow-lg rounded-lg border border-gray-200 flex items-center px-2 py-1.5 space-x-2">
              <Search className="w-4 h-4 text-gray-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === 'en' ? "Search..." : "查找..."}
                className="w-40 text-sm border-none focus:outline-none focus:ring-0 bg-transparent text-gray-800 placeholder-gray-400"
              />
              <div className="flex items-center space-x-1 border-l border-gray-200 pl-2">
                <span className="text-xs text-gray-500 min-w-12 text-center select-none">
                  {searchQuery ? `${searchMatches.length > 0 ? currentSearchIndex + 1 : 0} / ${searchMatches.length}` : ''}
                </span>
                <button 
                  onClick={handlePrevSearch}
                  disabled={searchMatches.length === 0}
                  className="p-1 hover:bg-gray-100 rounded text-gray-500 disabled:opacity-50"
                  title={lang === 'en' ? "Previous" : "上一个"}
                >
                  <ChevronDown className="w-4 h-4 transform rotate-180" />
                </button>
                <button 
                  onClick={handleNextSearch}
                  disabled={searchMatches.length === 0}
                  className="p-1 hover:bg-gray-100 rounded text-gray-500 disabled:opacity-50"
                  title={lang === 'en' ? "Next" : "下一个"}
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
                <button 
                  onClick={() => setShowSearch(false)}
                  className="p-1 hover:bg-red-50 rounded text-gray-400 hover:text-red-500 ml-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          <Grid 
            tableId={activeTableId}
            locateCellRequest={jobLocateRequest && jobLocateRequest.tableId === activeTableId ? jobLocateRequest : null}
            onLocateCellResult={(result) => {
              if (result.status === 'hidden') {
                window.alert('目标单元格当前可能被筛选或折叠隐藏，请清除筛选或展开分组后重试。');
              }
              if (result.status === 'not-found') {
                window.alert('没有找到目标单元格，记录或字段可能已经发生变化。');
              }
              setJobLocateRequest(null);
            }}
            viewMode={activeViewMode}
            lang={lang}
            username={userSettings.username}
            data={displayData}
            allRecords={data.records}
            searchQuery={showSearch ? searchQuery : ''}
            searchMatches={showSearch ? searchMatches : undefined}
            activeSearchMatch={showSearch && searchMatches.length > 0 ? searchMatches[currentSearchIndex] : null}
            rowHeight={rowHeight}
            groupConfig={isGroupTempDisabled ? [] : groupConfig}
            sortConfig={sortConfig}
            filterConfig={filterConfig}
            foldedGroups={foldedGroups}
            onFoldedGroupsChange={setFoldedGroups}
            onUpdateCellLinks={(links) => setData((prev: GridData) => ({ ...prev, cellLinks: links }))}
            gallerySettings={gallerySettings}
            onGallerySettingsChange={setGallerySettings}
            onUpdateGlobalAttachment={(url: string, updatedProps: any) => {
               const targetKey = normalizeAttachmentKey(url);
               setData((prev: any) => ({
                 ...prev,
                 records: prev.records.map((rec: any) => {
                     let changed = false;
                     const newRec = { ...rec };
                     prev.fields.forEach((f: any) => {
                         if (f.type === 'attachment' || f.type === 'aiImage' || f.type === 'aiVideo') {
                             const val = rec[f.id];
                             if (Array.isArray(val)) {
                                 const newVal = val.map(v => {
                                     const vUrl = typeof v === 'string' ? v : v.url;
                                     if (!v?.layer && normalizeAttachmentKey(vUrl) === targetKey) return typeof v === 'string' ? { url: vUrl, ...updatedProps } : { ...v, ...updatedProps };
                                     return v;
                                 });
                                 if (JSON.stringify(newVal) !== JSON.stringify(val)) {
                                     newRec[f.id] = newVal;
                                     changed = true;
                                 }
                             } else if (typeof val === 'string' && val.trim() !== '') {
                                 const parts = val.split(',').map(s => s.trim());
                                 if (parts.some(p => normalizeAttachmentKey(p) === targetKey)) {
                                     const newVal = parts.map(p => normalizeAttachmentKey(p) === targetKey ? { url: p, ...updatedProps } : { url: p });
                                     newRec[f.id] = newVal;
                                     changed = true;
                                 }
                             } else if (val && typeof val === 'object' && !Array.isArray(val)) {
                                 if (!val.layer && normalizeAttachmentKey(val.url) === targetKey) {
                                     newRec[f.id] = { ...val, ...updatedProps };
                                     changed = true;
                                 }
                             }
                         }
                     });
                     return changed ? newRec : rec;
                 })
               }));
            }}
            onUpdateRecord={handleUpdateRecord}
            onUpdateRecordsBatch={handleUpdateRecordsBatch}
            onPasteRecordsBatch={handlePasteRecordsBatch}
            onAddRecord={handleAddRecord}
            onInsertRecords={handleInsertRecords}
            onDeleteRecords={handleDeleteRecords}
            onAddField={handleAddField}
            onInsertField={handleInsertField}
            onDuplicateField={handleDuplicateField}
            onFreezeColumn={handleFreezeColumn}
            onIndividualFreezeColumn={handleIndividualFreezeColumn}
            onDeleteField={handleDeleteField}
            onRenameField={handleRenameField}
            onChangeFieldType={handleChangeFieldType}
            onResizeCol={handleResizeCol}
            onUpdateField={handleUpdateField}
            onReorderFields={handleReorderFields}
            onReorderRecords={handleReorderRecords}
            onSortField={(fieldId: string, direction: 'asc'|'desc'|null) => {
              if (direction) {
                setSortConfig({ fieldId, direction });
              } else {
                setSortConfig(null);
              }
            }}
            onFilterField={(fieldId: string, operator: string, value: any) => {
                 let newRules = [...filterConfig];
                 if (operator === 'clear_all') {
                     newRules = newRules.filter((r: any) => r.fieldId !== fieldId);
                 } else {
                     const existingIdx = newRules.findIndex((r: any) => r.fieldId === fieldId);
                     if (existingIdx >= 0) {
                        newRules[existingIdx] = { ...newRules[existingIdx], operator, value };
                     } else {
                        newRules.push({
                           id: Math.random().toString(36).substr(2, 9),
                           fieldId,
                           operator,
                           value
                        });
                     }
                 }
                 setFilterConfig(newRules);
            }}
            onRegisterAgentGenerationApi={registerAgentGenerationApi}
            modelSettings={effectiveModelSettings}
          />
        </div>

      {showNewProjectConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-xl font-semibold mb-4">{lang === 'en' ? 'New Project' : '新建工程'}</h2>
            <p className="text-gray-600 mb-6">{lang === 'en' ? 'Create a new project? Unsaved changes will be lost if not saved.' : '确定要新建工程吗？如果未保存为文件，当前的更改可能会丢失。'}</p>
            <div className="flex justify-end space-x-3">
              <button 
                onClick={() => setShowNewProjectConfirm(false)}
                className="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 transition-colors"
              >
                {lang === 'en' ? 'Cancel' : '取消'}
              </button>
              <button 
                onClick={confirmNewProject}
                className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
              >
                {lang === 'en' ? 'Confirm' : '确定'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center px-6 py-4 border-b border-gray-100 shrink-0">
              <h2 className="text-xl font-semibold">{lang === 'en' ? 'Settings' : '设置'}</h2>
              <button onClick={handleSettingsClose} className="text-gray-500 hover:text-gray-800"><X className="w-5 h-5"/></button>
            </div>
            
            <div className="p-6 overflow-y-auto flex-1">
              <div className="mb-6 pb-6 border-b border-gray-100">
               <h3 className="font-semibold text-gray-700 pb-2">{lang === 'en' ? 'Team Identity (Username)' : '团队身份 (用户名)'}</h3>
               <p className="text-[10px] text-gray-500 mb-2">{lang === 'en' ? 'Used for annotations and reviewing. Simply enter your name.' : '用于本机的审阅和批注标记的身份标识，无需密码只需填写你的名字。'}</p>
               <input 
                  type="text" 
                  className="w-full md:w-1/2 border border-gray-300 rounded-md px-3 py-2 text-sm" 
                  placeholder={lang === 'en' ? 'e.g. Alice' : '例如: 阿强'}
                  value={userSettings.username || ''}
                  onChange={e => setUserSettings({ ...userSettings, username: e.target.value })}
               />
            </div>

            <div className="grid grid-cols-1 gap-6">
              <ApiSettings tables={tables} modelSettings={effectiveModelSettings} setModelSettings={setModelSettings} lang={lang} />
            </div>

            <hr className="my-6 border-gray-200" />
            
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-semibold">{lang === 'en' ? 'Project Auto Backup' : '项目自动备份'}</h2>
            </div>
            
            <div className="space-y-4">
              <div className="flex items-center space-x-2">
                <input 
                  type="checkbox"
                  id="autosave-toggle"
                  checked={autoSaveSettings.enabled}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    if (checked) {
                      if (!(window as any).activeProjectFileHandle) {
                          alert(lang === 'en' ? 'Please save the project first before enabling auto-backup.' : '请先保存工程后再开启自动备份。');
                          return;
                      }
                      try {
                        let handle = await getHandle('autosave_dir');
                        if (handle) {
                            if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
                                try {
                                   await handle.requestPermission({ mode: 'readwrite' });
                                } catch (err) {}
                            }
                            if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') {
                                dirHandleRef.current = handle;
                                permissionStateRef.current = 'granted';
                                setAutoSaveSettings(prev => ({ ...prev, enabled: true, folderName: handle.name }));
                                return;
                            }
                        }
                        
                        handle = await (window as any).showDirectoryPicker({ 
                            mode: 'readwrite',
                            startIn: (window as any).activeProjectFileHandle
                        });
                        dirHandleRef.current = handle;
                        permissionStateRef.current = 'granted';
                        await setHandle('autosave_dir', handle);
                        setAutoSaveSettings(prev => ({ ...prev, enabled: true, folderName: handle.name }));
                      } catch (err) {
                        console.error('Failed to get directory', err);
                        setAutoSaveSettings(prev => ({ ...prev, enabled: false }));
                      }
                    } else {
                      dirHandleRef.current = null;
                      setAutoSaveSettings(prev => ({ ...prev, enabled: false }));
                    }
                  }}
                  className="w-4 h-4 text-blue-600 rounded border-gray-300"
                />
                <label htmlFor="autosave-toggle" className="text-sm font-medium text-gray-700">{lang === 'en' ? 'Enable project auto backup (saves as .backup in the project folder)' : '启用项目自动备份 (在当前工程所在文件夹中保存同名的 .backup 文件)'}</label>
              </div>
              
              {autoSaveSettings.enabled && (
                <div className="pl-6 space-y-4">
                  <div className="flex flex-col space-y-1">
                    <span className="text-sm font-medium text-gray-700">{lang === 'en' ? 'Backup Folder:' : '备份文件夹:'}</span>
                    <div className="flex items-center space-x-2">
                      <input 
                        type="text" 
                        readOnly 
                        value={autoSaveSettings.folderName || ''} 
                        className="px-2 py-1.5 text-sm border rounded bg-gray-50 flex-1 outline-none font-mono text-gray-600" 
                        placeholder={lang === 'en' ? 'No folder selected' : '未选择文件夹'}
                      />
                      <button 
                        onClick={async () => {
                          try {
                            const handle = await (window as any).showDirectoryPicker({ 
                                mode: 'readwrite',
                                startIn: (window as any).activeProjectFileHandle || undefined
                            });
                            dirHandleRef.current = handle;
                            permissionStateRef.current = 'granted';
                            await setHandle('autosave_dir', handle);
                            setAutoSaveSettings(prev => ({ ...prev, folderName: handle.name }));
                          } catch (err) {
                            console.error('Failed to get directory', err);
                          }
                        }}
                        className="px-3 py-1.5 text-sm bg-gray-100 border border-gray-200 hover:bg-gray-200 text-gray-700 rounded transition-colors"
                      >
                        {lang === 'en' ? 'Change Folder' : '更改文件夹'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{lang === 'en' ? 'Save Interval (Minutes)' : '保存间隔时长 (分钟)'}</label>
                    <input 
                      type="number"
                      min="1"
                      className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm"
                      value={autoSaveSettings.interval}
                      onChange={e => setAutoSaveSettings(prev => ({ ...prev, interval: parseInt(e.target.value) || 5 }))}
                    />
                  </div>
                </div>
              )}
            </div>
            </div>

            <div className="px-6 py-4 border-t border-gray-100 flex justify-end shrink-0">
               <button onClick={handleSettingsClose} className="bg-blue-600 text-white px-4 py-2 rounded-lg font-medium text-sm hover:bg-blue-700">Done</button>
            </div>
          </div>
        </div>
      )}
      {showJobCenter && (
        <NetworkJobCenter 
          lang={lang} 
          onClose={() => setShowJobCenter(false)} 
          flowKey={[effectiveModelSettings.image].flat().find(p=>p?.provider==='flow' && p.enabled!==false && p.key)?.key}
          currentOssBucket={currentOssBucket}
          onLocateCell={handleLocateJobCell}
          onBindToCell={(jobTableId, recordId, fieldId, url, job) => {
            if (jobTableId !== activeTableId) {
                alert('该任务属于其他表格，请先切换到原表格后再写回。');
                return;
            }
            const record = data.records.find(r => r.id === recordId);
            const fieldExists = data.fields.some(field => field.id === fieldId);
            
            if (!record || !fieldExists) {
                alert('原记录或字段已经不存在，无法自动写回。');
                return;
            }
            const currentValues = Array.isArray(record[fieldId]) ? record[fieldId] : (record[fieldId] ? [record[fieldId]] : []);
            const targetKey = normalizeAttachmentKey(url);
            
            const alreadyExists = currentValues.some(value => {
                const itemUrl = typeof value === 'string' ? value : value?.url;
                return normalizeAttachmentKey(itemUrl) === targetKey;
            });
            
            if (!alreadyExists) {
                handleUpdateRecord(recordId, fieldId, [...currentValues, ...(job?.layerItems ? jobItems(job,(p:string)=>p.replace(/\\/g,'/')) : [url])]);
            }
        }} />
      )}
      {toastMessage && (
        <div className="fixed bottom-4 left-1/2 transform -translate-x-1/2 z-[100] px-4 py-2 bg-gray-800 text-white rounded shadow-lg text-sm transition-opacity duration-300 pointer-events-none">
          {toastMessage}
        </div>
      )}
      </div>
    </div>
  );
}

function ToolbarButton({ icon, label, active = false, onClick }: { icon: React.ReactNode, label: string, active?: boolean, onClick?: () => void }) {
  return (
    <button className={`flex items-center space-x-1.5 px-2 py-1 rounded hover:bg-gray-100 transition-colors ${active ? 'bg-gray-100' : ''}`} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {active && <ChevronDown className="w-3.5 h-3.5 opacity-60 ml-0.5" />}
    </button>
  );
}
