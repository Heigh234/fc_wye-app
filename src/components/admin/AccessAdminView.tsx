import React, {useCallback, useEffect, useState} from 'react';
import {Copy, KeyRound, LogOut, ShieldCheck, Trash2, UserPlus} from 'lucide-react';
import {formatCaracasDateTime} from '../../../shared/normalize.ts';
import type {AuthorizedEmailRecord} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import {ConfirmDialog} from '../ui/ConfirmDialog.tsx';

interface AccessAdminViewProps {
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

export const AccessAdminView: React.FC<AccessAdminViewProps> = ({onNotify}) => {
  const [emails, setEmails] = useState<AuthorizedEmailRecord[]>([]);
  const [sessionCount, setSessionCount] = useState(0);
  const [newEmail, setNewEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [generatingEmail, setGeneratingEmail] = useState<string | null>(null);
  const [generatedCode, setGeneratedCode] = useState<{
    email: string;
    code: string;
    expiresAt: string;
  } | null>(null);

  const fetchAccess = useCallback(async () => {
    try {
      const data = await apiRequest<{
        emails: AuthorizedEmailRecord[];
        activeSessionCount: number;
      }>('/api/admin/access');
      setEmails(data.emails);
      setSessionCount(data.activeSessionCount);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudieron cargar los accesos.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{
      emails: AuthorizedEmailRecord[];
      activeSessionCount: number;
    }>('/api/admin/access')
      .then((data) => {
        if (cancelled) return;
        setEmails(data.emails);
        setSessionCount(data.activeSessionCount);
      })
      .catch((err) => {
        if (cancelled) return;
        onNotify(err instanceof ApiError ? err.message : 'No se pudieron cargar los accesos.', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onNotify]);

  const handleAuthorize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setSubmitting(true);
    try {
      await apiRequest('/api/admin/access', {
        method: 'POST',
        body: JSON.stringify({email: newEmail.trim()}),
      });
      setNewEmail('');
      onNotify('Correo autorizado correctamente.', 'success');
      fetchAccess();
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo autorizar el correo.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeEmail = async () => {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      await apiRequest(`/api/admin/access/${encodeURIComponent(revokeTarget)}`, {
        method: 'DELETE',
      });
      onNotify('Acceso retirado.', 'success');
      setRevokeTarget(null);
      fetchAccess();
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo retirar el acceso.', 'error');
    } finally {
      setRevoking(false);
    }
  };

  const handleGenerateCode = async (email: string) => {
    if (generatingEmail) return;
    setGeneratingEmail(email);
    try {
      const res = await apiRequest<{email: string; code: string; expiresAt: string}>(
        '/api/admin/reset-code',
        {
          method: 'POST',
          body: JSON.stringify({email}),
        }
      );
      setGeneratedCode(res);
      onNotify('Código temporal generado (válido por 30 minutos).', 'success');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo generar el código.', 'error');
    } finally {
      setGeneratingEmail(null);
    }
  };

  const handleRevokeAll = async () => {
    if (revokingAll) return;
    setRevokingAll(true);
    try {
      await apiRequest('/api/admin/revoke-sessions', {method: 'POST'});
      onNotify('Se cerraron todas las demás sesiones activas.', 'success');
      setConfirmRevokeAll(false);
      fetchAccess();
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Error al revocar sesiones.', 'error');
    } finally {
      setRevokingAll(false);
    }
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode.code);
      onNotify('Código copiado al portapapeles.', 'success');
    } catch {
      onNotify('Copia el código manualmente.', 'info');
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[var(--fg)] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5" style={{color: 'var(--primary)'}} />
            Administración de accesos
          </h2>
          <p className="text-sm text-[var(--muted-fg)] mt-0.5">
            Solo el propietario puede autorizar correos exactos, retirar accesos o generar códigos de recuperación sin internet.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmRevokeAll(true)}
          className="min-h-[44px] px-3.5 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] flex items-center gap-2 whitespace-nowrap"
        >
          <LogOut className="w-4 h-4" />
          Cerrar otras sesiones ({sessionCount})
        </button>
      </div>

      <form
        onSubmit={handleAuthorize}
        className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 flex flex-col sm:flex-row gap-3"
      >
        <input
          id="access-admin-new-email"
          name="email"
          type="email"
          required
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
          aria-label="Correo Gmail a autorizar"
          placeholder="Autorizar correo Gmail (ej. usuario@gmail.com)"
          className="flex-1 min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
        />
        <button
          type="submit"
          disabled={submitting}
          className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 shrink-0 whitespace-nowrap disabled:opacity-60"
          style={{backgroundColor: 'var(--primary)'}}
        >
          <UserPlus className="w-4 h-4" />
          Autorizar correo
        </button>
      </form>

      {generatedCode && (
        <div className="rounded-2xl border border-[var(--primary)] bg-[var(--primary-soft)] p-4 space-y-2">
          <p className="text-xs font-semibold text-[var(--fg)]">
            Código temporal para {generatedCode.email} (un solo uso):
          </p>
          <div className="flex items-center justify-between gap-3">
            <span className="text-2xl font-bold font-mono-num tracking-widest text-[var(--fg)]">
              {generatedCode.code}
            </span>
            <button
              type="button"
              onClick={handleCopyCode}
              className="min-h-[40px] px-3 rounded-xl bg-[var(--card)] border border-[var(--border)] text-xs font-semibold text-[var(--fg)] flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              Copiar
            </button>
          </div>
          <p className="text-xs text-[var(--muted-fg)]">
            Expira: {formatCaracasDateTime(generatedCode.expiresAt)}. Entrégalo manualmente; nunca se envía en texto plano al historial.
          </p>
        </div>
      )}

      {loading ? (
        <div className="space-y-2">
          {[1, 2].map((i) => (
            <div key={i} className="h-16 rounded-2xl bg-[var(--muted)] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
          {emails.map((rec) => (
            <div
              key={rec.email}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--fg)] break-all">
                  {rec.email}
                  {rec.isOwner && (
                    <span className="ml-2 text-xs font-bold" style={{color: 'var(--primary)'}}>
                      · Propietario
                    </span>
                  )}
                </p>
                <p className="text-xs text-[var(--muted-fg)] mt-0.5">
                  {rec.hasPassword ? 'Contraseña configurada' : 'Pendiente de activar'} · Autorizado el{' '}
                  {formatCaracasDateTime(rec.authorizedAt)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={generatingEmail !== null}
                  onClick={() => handleGenerateCode(rec.email)}
                  className="min-h-[40px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {generatingEmail === rec.email ? 'Generando...' : 'Código temporal'}
                </button>
                {!rec.isOwner && (
                  <button
                    type="button"
                    onClick={() => setRevokeTarget(rec.email)}
                    aria-label={`Retirar acceso a ${rec.email}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-[var(--border)] hover:bg-red-50 hover:text-[var(--danger)] flex items-center justify-center text-[var(--muted-fg)]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Retirar acceso"
        description={`Se retirará el acceso de ${revokeTarget} y sus sesiones activas quedarán bloqueadas inmediatamente. No se borran acciones históricas ni documentos.`}
        confirmLabel="Retirar acceso"
        destructive
        loading={revoking}
        onConfirm={handleRevokeEmail}
        onCancel={() => {
          if (!revoking) setRevokeTarget(null);
        }}
      />

      <ConfirmDialog
        open={confirmRevokeAll}
        title="Cerrar todas las demás sesiones"
        description="Se cerrará la sesión en todos los demás dispositivos conectados. Deberán ingresar nuevamente con su correo y contraseña."
        confirmLabel="Cerrar sesiones"
        destructive
        loading={revokingAll}
        onConfirm={handleRevokeAll}
        onCancel={() => {
          if (!revokingAll) setConfirmRevokeAll(false);
        }}
      />
    </div>
  );
};
