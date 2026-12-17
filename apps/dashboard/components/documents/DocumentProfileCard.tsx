'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { SectionCard, Button } from '@/components/ui/primitives';
import ProfileFields from './ProfileFields';
import type { DocumentProfile } from './types';

// Ajustes → Perfil: the same logo and details the nota de venta prints, editable
// without opening a sale.
export default function DocumentProfileCard({ toast }: { toast: (msg: string, tone?: 'success' | 'info' | 'error') => void }) {
  const [profile, setProfile] = useState<DocumentProfile | null>(null);
  const [logoDirty, setLogoDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => { api<DocumentProfile>('/api/documents/profile').then(setProfile).catch(() => {}); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || saving) return;
    setSaving(true);
    try {
      const { logo, ...rest } = profile;
      setProfile(await api<DocumentProfile>('/api/documents/profile', { method: 'PUT', body: JSON.stringify(logoDirty ? { ...rest, logo } : rest) }));
      setLogoDirty(false);
      toast('Datos de la nota de venta guardados', 'success');
    } catch (err: any) {
      toast(err.message ?? 'No se pudo guardar', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (!profile) return null;
  return (
    <form onSubmit={save}>
      <SectionCard title="Nota de venta" desc="Tu logo y tus datos, arriba de cada nota de venta que emites desde el historial.">
        <div className="space-y-4">
          <ProfileFields value={profile} toast={toast} onChange={setProfile}
            onLogoChange={(logo) => { setProfile({ ...profile, logo }); setLogoDirty(true); }} />
          <Button disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</Button>
        </div>
      </SectionCard>
    </form>
  );
}
