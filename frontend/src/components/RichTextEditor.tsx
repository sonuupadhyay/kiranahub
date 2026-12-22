import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Heading1,
  Heading2,
  Highlighter,
  Image as ImageIcon,
  Indent,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Minus,
  Outdent,
  Quote,
  Redo2,
  Search,
  Strikethrough,
  Table,
  Underline,
  Undo2,
} from 'lucide-react';

export function sanitizeEditorHtmlClient(raw: string): string {
  if (!raw) return '';
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,form,svg,meta,link,base').forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
      }
      if ((name === 'href' || name === 'src') && (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = 'Write formatted content...',
  disabled = false,
  onOpenMediaPicker,
}: {
  value: string;
  onChange: (nextHtml: string) => void;
  placeholder?: string;
  disabled?: boolean;
  onOpenMediaPicker?: (insertFn: (url: string, alt?: string) => void) => void;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [findTerm, setFindTerm] = useState('');
  const [showFind, setShowFind] = useState(false);
  const [textColor, setTextColor] = useState('#0f172a');
  const [highlightColor, setHighlightColor] = useState('#fef08a');

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (el.innerHTML !== value) {
      el.innerHTML = value || '';
    }
  }, [value]);

  const emitChange = () => {
    if (!editorRef.current) return;
    onChange(sanitizeEditorHtmlClient(editorRef.current.innerHTML));
  };

  const exec = (cmd: string, val?: string) => {
    if (disabled) return;
    editorRef.current?.focus();
    document.execCommand(cmd, false, val);
    emitChange();
  };

  const insertLink = () => {
    if (disabled) return;
    const url = window.prompt('Enter safe URL (https://..., /page/..., mailto:...):', 'https://');
    if (!url) return;
    const clean = url.trim();
    if (/^(javascript|vbscript|data:text):/i.test(clean)) return;
    exec('createLink', clean);
  };

  const insertImageByUrl = (url: string, alt = 'Image') => {
    if (!url || /^(javascript|vbscript|data:text):/i.test(url)) return;
    exec('insertHTML', `<img src="${url.replace(/"/g, '&quot;')}" alt="${alt.replace(/"/g, '&quot;')}" style="max-width: 100%; border-radius: 8px;" />`);
  };

  const insertTable = () => {
    if (disabled) return;
    const html = `<table border="1" style="width:100%;border-collapse:collapse;margin:8px 0;"><thead><tr><th style="padding:6px;">Heading 1</th><th style="padding:6px;">Heading 2</th></tr></thead><tbody><tr><td style="padding:6px;">Cell 1</td><td style="padding:6px;">Cell 2</td></tr></tbody></table><p></p>`;
    exec('insertHTML', html);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const html = e.clipboardData.getData('text/html');
    if (html) {
      e.preventDefault();
      const cleaned = sanitizeEditorHtmlClient(html);
      document.execCommand('insertHTML', false, cleaned);
      emitChange();
    }
  };

  const plainText = (editorRef.current?.innerText ?? value.replace(/<[^>]+>/g, ' ')).trim();
  const wordCount = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  const charCount = plainText.length;

  const findMatchCount =
    findTerm.trim() && plainText
      ? (plainText.toLowerCase().match(new RegExp(findTerm.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length
      : 0;

  return (
    <div
      className={`border border-slate-200 rounded-xl bg-white flex flex-col overflow-hidden ${
        fullscreen ? 'fixed inset-4 z-50 shadow-2xl' : ''
      }`}
    >
      {/* Toolbar */}
      <div className="px-2.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1">
        <button type="button" disabled={disabled} onClick={() => exec('undo')} title="Undo" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('redo')} title="Redo" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Redo2 className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-slate-300 mx-0.5" />

        <button type="button" disabled={disabled} onClick={() => exec('bold')} title="Bold" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('italic')} title="Italic" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('underline')} title="Underline" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Underline className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('strikeThrough')} title="Strikethrough" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Strikethrough className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-slate-300 mx-0.5" />

        <button type="button" disabled={disabled} onClick={() => exec('formatBlock', 'h1')} title="Heading 1" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Heading1 className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('formatBlock', 'h2')} title="Heading 2" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Heading2 className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('formatBlock', 'p')} title="Paragraph" className="px-2 py-1 text-[11px] font-bold rounded hover:bg-white text-slate-700">
          P
        </button>

        <select
          disabled={disabled}
          onChange={(e) => exec('fontSize', e.target.value)}
          defaultValue="3"
          title="Font Size"
          className="text-[11px] border border-slate-200 rounded px-1.5 py-1 bg-white"
        >
          <option value="2">Small</option>
          <option value="3">Normal</option>
          <option value="4">Medium</option>
          <option value="5">Large</option>
        </select>

        <label className="flex items-center gap-0.5 px-1 cursor-pointer" title="Text Color">
          <span className="text-[10px] font-bold text-slate-600">A</span>
          <input
            type="color"
            disabled={disabled}
            value={textColor}
            onChange={(e) => {
              setTextColor(e.target.value);
              exec('foreColor', e.target.value);
            }}
            className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
          />
        </label>
        <label className="flex items-center gap-0.5 px-1 cursor-pointer" title="Highlight Color">
          <Highlighter className="w-3 h-3 text-slate-600" />
          <input
            type="color"
            disabled={disabled}
            value={highlightColor}
            onChange={(e) => {
              setHighlightColor(e.target.value);
              exec('hiliteColor', e.target.value);
            }}
            className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
          />
        </label>
        <span className="w-px h-4 bg-slate-300 mx-0.5" />

        <button type="button" disabled={disabled} onClick={() => exec('justifyLeft')} title="Align Left" className="p-1.5 rounded hover:bg-white text-slate-700">
          <AlignLeft className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('justifyCenter')} title="Align Center" className="p-1.5 rounded hover:bg-white text-slate-700">
          <AlignCenter className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('justifyRight')} title="Align Right" className="p-1.5 rounded hover:bg-white text-slate-700">
          <AlignRight className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('insertUnorderedList')} title="Bullet List" className="p-1.5 rounded hover:bg-white text-slate-700">
          <List className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('insertOrderedList')} title="Numbered List" className="p-1.5 rounded hover:bg-white text-slate-700">
          <ListOrdered className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('indent')} title="Indent" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Indent className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('outdent')} title="Outdent" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Outdent className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-slate-300 mx-0.5" />

        <button type="button" disabled={disabled} onClick={insertLink} title="Insert Link" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Link2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (onOpenMediaPicker) {
              onOpenMediaPicker(insertImageByUrl);
            } else {
              const url = window.prompt('Enter safe image URL:');
              if (url) insertImageByUrl(url.trim());
            }
          }}
          title="Insert Image"
          className="p-1.5 rounded hover:bg-white text-slate-700"
        >
          <ImageIcon className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={insertTable} title="Insert Table" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Table className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('formatBlock', 'blockquote')} title="Blockquote" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Quote className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('insertHorizontalRule')} title="Divider" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={disabled} onClick={() => exec('removeFormat')} title="Clear Formatting" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Eraser className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={() => setShowFind((f) => !f)} title="Find Text" className="p-1.5 rounded hover:bg-white text-slate-700">
          <Search className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={() => setFullscreen((f) => !f)} title="Toggle Fullscreen" className="p-1.5 rounded hover:bg-white text-slate-700 ml-auto">
          {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {showFind && (
        <div className="px-3 py-1.5 bg-blue-50/70 border-b border-slate-200 flex items-center gap-2 text-xs">
          <Search className="w-3.5 h-3.5 text-blue-600" />
          <input
            value={findTerm}
            onChange={(e) => setFindTerm(e.target.value)}
            placeholder="Find text in document..."
            className="text-xs border rounded px-2 py-1 bg-white flex-1 max-w-xs"
          />
          {findTerm.trim() && <span className="text-[11px] font-semibold text-blue-800">{findMatchCount} match(es)</span>}
        </div>
      )}

      {/* Editable Canvas */}
      <div
        ref={editorRef}
        contentEditable={!disabled}
        onInput={emitChange}
        onPaste={handlePaste}
        data-placeholder={placeholder}
        className={`p-4 text-sm text-slate-800 focus:outline-none overflow-y-auto prose prose-sm max-w-none ${
          fullscreen ? 'flex-1' : 'min-h-[240px] max-h-[460px]'
        } ${disabled ? 'bg-slate-50 text-slate-500 cursor-not-allowed' : ''}`}
      />

      {/* Footer Metrics */}
      <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
        <span>{wordCount} words • {charCount} characters</span>
        <span>XSS-sanitized HTML</span>
      </div>
    </div>
  );
}
