import React, {useState} from 'react';
import {KeyRound, Lock, ShieldAlert, UserCheck} from 'lucide-react';
import type {AuthUser} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import {PWAInstallButton} from '../ui/PWAInstallButton.tsx';

interface AuthScreenProps {
  needsOwnerSetup: boolean;
  unauthorized: boolean;
  unauthorizedEmail?: string | null;
  onAuthenticated: (user: AuthUser) => void;
  onLogout: () => void;
}

type AuthMode = 'login' | 'activate' | 'reset';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsOwnerSetup,
  unauthorized,
  unauthorizedEmail,
  onAuthenticated,
  onLogout,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (unauthorized) {
    return (
      <div className="min-h-dvh bg-[var(--bg)] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-[var(--card)] border border-[var(--border)] p-6 text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-red-50 flex items-center justify-center text-[var(--danger)] mb-4">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-[var(--fg)]">Acceso no autorizado</h1>
          <p className="mt-2 text-sm text-[var(--muted-fg)] leading-relaxed">
            {unauthorizedEmail ? (
              <>
                La cuenta <span className="font-semibold text-[var(--fg)]">{unauthorizedEmail}</span> no tiene
                autorización vigente para acceder a la bodega. Solicita acceso al propietario.
              </>
            ) : (
              'Tu cuenta no tiene autorización vigente para acceder a la bodega.'
            )}
          </p>
          <button
            type="button"
            onClick={onLogout}
            className="mt-6 w-full min-h-[44px] rounded-xl bg-[var(--primary)] text-white text-sm font-semibold"
          >
            Volver al inicio de sesión
          </button>
        </div>
      </div>
    );
  }

  const handleSetupOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<{user: AuthUser}>('/api/auth/setup-owner', {
        method: 'POST',
        body: JSON.stringify({email, password, displayName: displayName || 'Propietario'}),
      });
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear la cuenta propietaria.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const data = await apiRequest<{user: AuthUser}>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({email, password}),
        });
        onAuthenticated(data.user);
      } else if (mode === 'activate') {
        if (password !== confirmPassword) {
          setError('Las contraseñas no coinciden.');
          setLoading(false);
          return;
        }
        const data = await apiRequest<{user: AuthUser}>('/api/auth/activate', {
          method: 'POST',
          body: JSON.stringify({email, password, displayName}),
        });
        onAuthenticated(data.user);
      } else {
        if (password !== confirmPassword) {
          setError('Las contraseñas no coinciden.');
          setLoading(false);
          return;
        }
        const data = await apiRequest<{user: AuthUser}>('/api/auth/reset-with-code', {
          method: 'POST',
          body: JSON.stringify({email, code: resetCode, newPassword: password}),
        });
        onAuthenticated(data.user);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al procesar la solicitud.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--bg)] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--fg)]">
              Bodega FC + W&amp;E
            </h1>
            <p className="mt-1 text-sm text-[var(--muted-fg)]">
              Acceso compartido para la operación de ambas distribuidoras.
            </p>
          </div>
          <PWAInstallButton />
        </div>

        <div className="rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 sm:p-6">
          {needsOwnerSetup ? (
            <form onSubmit={handleSetupOwner} className="space-y-4">
              <div className="flex items-start gap-3 pb-3 border-b border-[var(--border)]">
                <UserCheck className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-bold text-[var(--fg)]">Configuración inicial del propietario</h2>
                  <p className="text-xs text-[var(--muted-fg)] mt-0.5">
                    Crea la cuenta propietaria única para administrar accesos y comenzar a operar.
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="auth-setup-name" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Nombre</label>
                <input
                  id="auth-setup-name"
                  name="displayName"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Propietario"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                />
              </div>

              <div>
                <label htmlFor="auth-setup-email" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Correo del propietario</label>
                <input
                  id="auth-setup-email"
                  name="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="tu-correo@gmail.com"
                  autoComplete="email"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                />
              </div>

              <div>
                <label htmlFor="auth-setup-password" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">
                  Contraseña de la aplicación (mínimo 8 caracteres)
                </label>
                <input
                  id="auth-setup-password"
                  name="password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                />
                <p className="mt-1 text-xs text-[var(--muted-fg)]">
                  Usa una contraseña propia de la aplicación, nunca la de tu cuenta Google.
                </p>
              </div>

              <div>
                <label htmlFor="auth-setup-confirm-password" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Confirmar contraseña</label>
                <input
                  id="auth-setup-confirm-password"
                  name="confirmPassword"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                />
              </div>

              {error && (
                <p className="text-sm text-[var(--danger)] font-medium" role="alert">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] rounded-xl text-sm font-semibold text-white transition-colors disabled:opacity-60"
                style={{backgroundColor: 'var(--primary)'}}
              >
                {loading ? 'Configurando...' : 'Crear cuenta propietaria'}
              </button>
            </form>
          ) : (
            <>
              <div className="flex gap-1 p-1 rounded-xl bg-[var(--muted)] mb-5">
                {(
                  [
                    {id: 'login', label: 'Ingresar'},
                    {id: 'activate', label: 'Activar'},
                    {id: 'reset', label: 'Código'},
                  ] as Array<{id: AuthMode; label: string}>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setMode(t.id);
                      setError(null);
                    }}
                    className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      mode === t.id
                        ? 'bg-[var(--card)] text-[var(--fg)] shadow-sm'
                        : 'text-[var(--muted-fg)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="flex items-start gap-2.5 pb-2">
                  {mode === 'reset' ? (
                    <KeyRound className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
                  ) : (
                    <Lock className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
                  )}
                  <p className="text-xs text-[var(--muted-fg)] leading-relaxed">
                    {mode === 'login' &&
                      'Ingresa con el correo autorizado por el propietario y tu contraseña propia de la aplicación.'}
                    {mode === 'activate' &&
                      'Si el propietario ya autorizó tu correo, crea tu contraseña de la aplicación aquí.'}
                    {mode === 'reset' &&
                      'Restablece tu contraseña sin internet usando el código temporal que te entregó el propietario.'}
                  </p>
                </div>

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Correo electrónico</label>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="correo@gmail.com"
                    autoComplete="email"
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                  />
                </div>

                {mode === 'activate' && (
                  <div>
                    <label htmlFor="auth-display-name" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Tu nombre</label>
                    <input
                      id="auth-display-name"
                      name="displayName"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Nombre visible"
                      className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                    />
                  </div>
                )}

                {mode === 'reset' && (
                  <div>
                    <label htmlFor="auth-reset-code" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Código temporal</label>
                    <input
                      id="auth-reset-code"
                      name="resetCode"
                      type="text"
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      placeholder="0000-0000"
                      className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-mono-num tracking-wider text-[var(--fg)]"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">
                    {mode === 'reset' ? 'Nueva contraseña' : 'Contraseña de la app'}
                  </label>
                  <input
                    id="auth-password"
                    name="password"
                    type="password"
                    required
                    minLength={mode === 'login' ? 1 : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                  />
                </div>

                {mode !== 'login' && (
                  <div>
                    <label htmlFor="auth-confirm-password" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Confirmar contraseña</label>
                    <input
                      id="auth-confirm-password"
                      name="confirmPassword"
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                    />
                  </div>
                )}

                {error && (
                  <p className="text-sm text-[var(--danger)] font-medium" role="alert">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-xl text-sm font-semibold text-white transition-colors disabled:opacity-60"
                  style={{backgroundColor: 'var(--primary)'}}
                >
                  {loading
                    ? 'Verificando...'
                    : mode === 'login'
                    ? 'Iniciar sesión'
                    : mode === 'activate'
                    ? 'Activar cuenta'
                    : 'Cambiar contraseña'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-[var(--muted-fg)]">
          Los catálogos iniciales de Bodega FC y W&amp;E están listos para consultar tras ingresar.
        </p>
      </div>
    </div>
  );
};
