'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderLock, Upload, Download } from 'lucide-react';
import { apiRequest, API_BASE, getAccessToken } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function DocumentsPage() {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('POLICY');
  const [accessScope, setAccessScope] = useState('EMPLOYEE_HR');
  const [content, setContent] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: docs = [] } = useQuery({
    queryKey: ['documents'],
    queryFn: () => apiRequest<any[]>('/documents'),
  });

  const uploadMut = useMutation({
    mutationFn: () =>
      apiRequest('/documents', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: user?.employeeId,
          title,
          category,
          accessScope,
          content: content || 'Synthetic PeopleCore verified document record.',
        }),
      }),
    onSuccess: () => {
      setTitle('');
      setContent('');
      setFeedback('Document uploaded with SHA-256 integrity checksum and RBAC scope.');
      qc.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  const handleDownload = async (doc: any) => {
    const resp = await fetch(`${API_BASE}/documents/${doc.id}/download`, {
      headers: { Authorization: `Bearer ${getAccessToken()}` },
    });
    if (!resp.ok) {
      setFeedback('Download denied or file unavailable.');
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Secure Document Center</h1>
        <p className="text-sm text-stone-600">Role-scoped employee records, versioning, checksums, and audited downloads.</p>
      </div>

      {feedback && (
        <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">{feedback}</div>
      )}

      {can('documents:write') && user?.employeeId && (
        <div className="card-surface p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Upload className="h-4 w-4 text-forest-700" />
            Upload Synthetic Document
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              placeholder="Document Title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="input-field"
            />
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="input-field">
              <option value="OFFER_LETTER">Offer Letter</option>
              <option value="CONTRACT">Contract</option>
              <option value="POLICY">Policy</option>
              <option value="TAX_FORM">Tax Form</option>
              <option value="OTHER">Other</option>
            </select>
            <select value={accessScope} onChange={(e) => setAccessScope(e.target.value)} className="input-field">
              <option value="PUBLIC_TENANT">Tenant Public</option>
              <option value="EMPLOYEE_HR">Employee &amp; HR</option>
              <option value="HR_ONLY">HR Only</option>
              <option value="PAYROLL_ONLY">Payroll Only</option>
            </select>
          </div>
          <div className="flex gap-3">
            <input
              placeholder="Document text content..."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="input-field flex-1"
            />
            <button onClick={() => uploadMut.mutate()} disabled={!title || uploadMut.isPending} className="btn-primary">
              Upload
            </button>
          </div>
        </div>
      )}

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500 border-b border-stone-200">
            <tr>
              <th className="px-4 py-3">Document</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Access Scope</th>
              <th className="px-4 py-3">Version</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {docs.map((d: any) => (
              <tr key={d.id}>
                <td className="px-4 py-3 flex items-center gap-2 font-medium">
                  <FolderLock className="h-4 w-4 text-forest-700" />
                  {d.title}
                </td>
                <td className="px-4 py-3 text-xs font-mono">{d.category}</td>
                <td className="px-4 py-3">
                  <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium">{d.accessScope}</span>
                </td>
                <td className="px-4 py-3 font-mono text-xs">v{d.version}</td>
                <td className="px-4 py-3">
                  <button onClick={() => handleDownload(d)} className="inline-flex items-center gap-1 text-xs text-forest-700 hover:underline">
                    <Download className="h-3.5 w-3.5" /> Download
                  </button>
                </td>
              </tr>
            ))}
            {docs.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                  No documents uploaded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
