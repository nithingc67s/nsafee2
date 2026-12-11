import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Plus, Star, Trash2, Upload, CheckCircle2 } from 'lucide-react';
import { Button, Card, CardHeader, InputField, SelectField, StatusIndicator } from './ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const ALL_QUESTION_TYPES = [
  { value: 'MCQ', label: 'MCQ' },
  { value: 'SHORT_ANSWER', label: 'Short Answer' },
  { value: 'SHORT_ESSAY', label: 'Short Essay' },
  { value: 'LONG_ANSWER', label: 'Long Answer' },
  { value: 'DESCRIPTIVE', label: 'Descriptive' },
  { value: 'NUMERICAL', label: 'Numerical / Problem Solving' },
  { value: 'CASE_STUDY', label: 'Case Study' },
  { value: 'CODING', label: 'Programming Questions' },
  { value: 'MULTI_SELECT', label: 'Multi-Select' },
  { value: 'TRUE_FALSE', label: 'True / False' },
  { value: 'CUSTOM', label: 'Custom Type' }
];

export function InstitutionalTemplateManager({ onTemplatesChanged }) {
  const { showToast } = useToast();
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [mode, setMode] = useState('list'); // 'list' | 'create' | 'upload'

  const [form, setForm] = useState({
    code: '',
    name: '',
    institutionName: '',
    departmentName: '',
    headerSubtitle: '',
    institutionLogoUrl: '',
    defaultAcademicYear: '2025-2026',
    defaultExamTitle: 'Semester End Examination',
    defaultInstructions:
      '1. Answer all sections carefully.\n2. Figures to the right indicate full marks.\n3. Where internal choice (OR) is provided, answer any ONE alternative.',
    footerText: 'Confidential — Institutional Examination Cell',
    numberingStyle: 'Q1',
    internalChoiceLabel: 'OR',
    showPageNumbers: true,
    showBloomTags: true,
    showModuleTags: true,
    supportedQuestionTypes: ALL_QUESTION_TYPES.map((t) => t.value),
    customQuestionTypesText: 'Algorithm Trace, Architecture Diagram',
    isDefault: false
  });

  const [uploadMeta, setUploadMeta] = useState({
    file: null,
    name: '',
    code: '',
    institutionName: '',
    departmentName: '',
    isDefault: false
  });

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/ai/question-papers/templates');
      const list = res.data.templates || [];
      setTemplates(list);
      onTemplatesChanged?.(list);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast, onTemplatesChanged]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const toggleSupportedType = (typeVal) => {
    setForm((prev) => {
      const exists = prev.supportedQuestionTypes.includes(typeVal);
      const next = exists
        ? prev.supportedQuestionTypes.filter((t) => t !== typeVal)
        : [...prev.supportedQuestionTypes, typeVal];
      return { ...prev, supportedQuestionTypes: next.length > 0 ? next : prev.supportedQuestionTypes };
    });
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const customQuestionTypes = form.customQuestionTypesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await api.post('/ai/question-papers/templates', {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        institutionName: form.institutionName.trim(),
        departmentName: form.departmentName.trim(),
        headerSubtitle: form.headerSubtitle.trim(),
        institutionLogoUrl: form.institutionLogoUrl.trim(),
        defaultAcademicYear: form.defaultAcademicYear.trim(),
        defaultExamTitle: form.defaultExamTitle.trim(),
        defaultInstructions: form.defaultInstructions.trim(),
        footerText: form.footerText.trim(),
        numberingStyle: form.numberingStyle,
        internalChoiceLabel: form.internalChoiceLabel.trim() || 'OR',
        showPageNumbers: form.showPageNumbers,
        showBloomTags: form.showBloomTags,
        showModuleTags: form.showModuleTags,
        supportedQuestionTypes: form.supportedQuestionTypes,
        customQuestionTypes,
        isDefault: form.isDefault
      });
      showToast('Institutional question paper template created.', 'success');
      setMode('list');
      setForm((p) => ({ ...p, code: '', name: '' }));
      await loadTemplates();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!uploadMeta.file) {
      showToast('Select a .json, .docx, .txt, or .pdf template file.', 'error');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', uploadMeta.file);
      if (uploadMeta.name.trim()) fd.append('name', uploadMeta.name.trim());
      if (uploadMeta.code.trim()) fd.append('code', uploadMeta.code.trim());
      if (uploadMeta.institutionName.trim()) fd.append('institutionName', uploadMeta.institutionName.trim());
      if (uploadMeta.departmentName.trim()) fd.append('departmentName', uploadMeta.departmentName.trim());
      fd.append('isDefault', String(Boolean(uploadMeta.isDefault)));
      await api.post('/ai/question-papers/templates/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      showToast('Institutional template uploaded and configured.', 'success');
      setMode('list');
      setUploadMeta({ file: null, name: '', code: '', institutionName: '', departmentName: '', isDefault: false });
      await loadTemplates();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSetDefault = async (tpl) => {
    try {
      await api.patch(`/ai/question-papers/templates/${tpl._id}`, { isDefault: true });
      showToast(`"${tpl.name}" set as default institutional template.`, 'success');
      await loadTemplates();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDelete = async (tpl) => {
    try {
      await api.delete(`/ai/question-papers/templates/${tpl._id}`);
      showToast(`Template "${tpl.name}" archived.`, 'success');
      await loadTemplates();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <Card>
      <CardHeader
        title="Institutional Fixed Question Paper Templates"
        subtitle="Upload or configure fixed institutional templates used by the Dynamic AI Question Paper Generator"
        action={
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant={mode === 'create' ? 'primary' : 'outline'}
              icon={Plus}
              onClick={() => setMode(mode === 'create' ? 'list' : 'create')}
            >
              Configure Template
            </Button>
            <Button
              size="xs"
              variant={mode === 'upload' ? 'primary' : 'outline'}
              icon={Upload}
              onClick={() => setMode(mode === 'upload' ? 'list' : 'upload')}
            >
              Upload File
            </Button>
          </div>
        }
        className="mb-4"
      />

      {mode === 'create' && (
        <form onSubmit={handleCreate} className="space-y-3.5 p-4 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)] mb-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <InputField
              label="Template Code *"
              placeholder="e.g. BIT-MCA-SEE"
              required
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
            <InputField
              label="Template Name *"
              placeholder="e.g. MCA Semester End Exam Template"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <InputField
              label="Default Academic Year"
              placeholder="2025-2026"
              value={form.defaultAcademicYear}
              onChange={(e) => setForm({ ...form, defaultAcademicYear: e.target.value })}
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <InputField
              label="Institution Name *"
              placeholder="e.g. Bangalore Institute of Technology"
              required
              value={form.institutionName}
              onChange={(e) => setForm({ ...form, institutionName: e.target.value })}
            />
            <InputField
              label="Department Name"
              placeholder="e.g. Department of MCA"
              value={form.departmentName}
              onChange={(e) => setForm({ ...form, departmentName: e.target.value })}
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <InputField
              label="Header Subtitle"
              placeholder="Autonomous Examination Cell"
              value={form.headerSubtitle}
              onChange={(e) => setForm({ ...form, headerSubtitle: e.target.value })}
            />
            <SelectField
              label="Question Numbering Style"
              value={form.numberingStyle}
              onChange={(e) => setForm({ ...form, numberingStyle: e.target.value })}
            >
              <option value="Q1">Q1, Q2, Q3(A)/Q3(B)</option>
              <option value="NUMERIC">1, 2, 3(A)/3(B)</option>
              <option value="ALPHA_SUB">1, 2, 3(a)/3(b)</option>
            </SelectField>
            <InputField
              label="Internal Choice Divider"
              value={form.internalChoiceLabel}
              onChange={(e) => setForm({ ...form, internalChoiceLabel: e.target.value })}
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <InputField
              label="Institutional Logo URL (https:// optional)"
              placeholder="https://institution.edu/logo.png"
              value={form.institutionLogoUrl}
              onChange={(e) => setForm({ ...form, institutionLogoUrl: e.target.value })}
            />
            <InputField
              label="Page Footer Text"
              value={form.footerText}
              onChange={(e) => setForm({ ...form, footerText: e.target.value })}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1.5">
              Supported Question Types
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_QUESTION_TYPES.map((t) => {
                const active = form.supportedQuestionTypes.includes(t.value);
                return (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => toggleSupportedType(t.value)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                      active
                        ? 'bg-[var(--nexus-primary)] text-white border-[var(--nexus-primary)]'
                        : 'bg-[var(--nexus-surface)] text-[var(--nexus-text-secondary)] border-[var(--nexus-border)]'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          <InputField
            label="Custom Question Types (comma-separated, optional)"
            value={form.customQuestionTypesText}
            onChange={(e) => setForm({ ...form, customQuestionTypesText: e.target.value })}
          />

          <div>
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">
              Default Instructions to Students
            </label>
            <textarea
              rows={3}
              value={form.defaultInstructions}
              onChange={(e) => setForm({ ...form, defaultInstructions: e.target.value })}
              className="w-full rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] px-3 py-2 text-xs text-[var(--nexus-text)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--nexus-text)]">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.showPageNumbers}
                onChange={(e) => setForm({ ...form, showPageNumbers: e.target.checked })}
              />
              Show Page Numbers
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.showBloomTags}
                onChange={(e) => setForm({ ...form, showBloomTags: e.target.checked })}
              />
              Show Bloom Tags
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.showModuleTags}
                onChange={(e) => setForm({ ...form, showModuleTags: e.target.checked })}
              />
              Show Module Tags
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
              />
              Set as Default Template
            </label>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? 'Saving Template...' : 'Save Institutional Template'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setMode('list')}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {mode === 'upload' && (
        <form onSubmit={handleUpload} className="space-y-3 p-4 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)] mb-4">
          <p className="text-xs text-[var(--nexus-text-secondary)]">
            Upload an institutional question paper template file (<strong>.json</strong>, <strong>.docx</strong>,{' '}
            <strong>.txt</strong>, or <strong>.pdf</strong>). Header fields and instructions are extracted automatically
            and can be overridden below.
          </p>
          <input
            type="file"
            accept=".json,.docx,.txt,.md,.pdf"
            onChange={(e) => setUploadMeta((p) => ({ ...p, file: e.target.files?.[0] || null }))}
            className="block w-full text-xs text-[var(--nexus-text)] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[var(--nexus-primary-soft)] file:text-[var(--nexus-primary)]"
          />
          <div className="grid sm:grid-cols-2 gap-3">
            <InputField
              label="Template Name (optional override)"
              value={uploadMeta.name}
              onChange={(e) => setUploadMeta((p) => ({ ...p, name: e.target.value }))}
            />
            <InputField
              label="Template Code (optional)"
              value={uploadMeta.code}
              onChange={(e) => setUploadMeta((p) => ({ ...p, code: e.target.value }))}
            />
            <InputField
              label="Institution Name (required if not in file)"
              value={uploadMeta.institutionName}
              onChange={(e) => setUploadMeta((p) => ({ ...p, institutionName: e.target.value }))}
            />
            <InputField
              label="Department Name (optional)"
              value={uploadMeta.departmentName}
              onChange={(e) => setUploadMeta((p) => ({ ...p, departmentName: e.target.value }))}
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--nexus-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={uploadMeta.isDefault}
              onChange={(e) => setUploadMeta((p) => ({ ...p, isDefault: e.target.checked }))}
            />
            Set as Default Institutional Template
          </label>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={uploading}>
              {uploading ? 'Uploading...' : 'Upload & Register Template'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setMode('list')}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-xs text-[var(--nexus-text-secondary)]">Loading institutional templates...</p>
      ) : templates.length === 0 ? (
        <div className="p-4 rounded-xl border border-amber-300 bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
          No institutional question paper templates are configured yet. Click <strong>Configure Template</strong> or{' '}
          <strong>Upload File</strong> above so faculty can generate papers using an official template.
        </div>
      ) : (
        <div className="space-y-2.5">
          {templates.map((tpl) => (
            <div
              key={tpl._id}
              className="p-3.5 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] flex flex-wrap items-start justify-between gap-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="w-4 h-4 text-[var(--nexus-primary)] shrink-0" />
                  <span className="text-sm font-bold text-[var(--nexus-text)]">{tpl.name}</span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[var(--nexus-surface-2)] text-[var(--nexus-text-secondary)]">
                    {tpl.code}
                  </span>
                  {tpl.isDefault && <StatusIndicator label="Default" tone="success" />}
                </div>
                <p className="text-xs text-[var(--nexus-text-secondary)] mt-1">
                  {tpl.institutionName}
                  {tpl.departmentName ? ` • ${tpl.departmentName}` : ''}
                </p>
                <p className="text-[11px] text-[var(--nexus-text-muted)] mt-1">
                  Numbering: <strong>{tpl.numberingStyle}</strong> · Choice Divider:{' '}
                  <strong>{tpl.internalChoiceLabel}</strong> · Types:{' '}
                  <strong>{(tpl.supportedQuestionTypes || []).length}</strong>
                  {tpl.sourceFile?.originalFilename ? ` · Uploaded: ${tpl.sourceFile.originalFilename}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {!tpl.isDefault && (
                  <Button size="xs" variant="outline" icon={Star} onClick={() => handleSetDefault(tpl)}>
                    Set Default
                  </Button>
                )}
                {tpl.isDefault && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 px-2">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Active Default
                  </span>
                )}
                <Button size="xs" variant="ghost" icon={Trash2} onClick={() => handleDelete(tpl)}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
