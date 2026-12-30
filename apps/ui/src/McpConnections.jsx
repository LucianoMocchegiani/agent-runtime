import { useCallback, useEffect, useState } from 'react';
import client from './client.js';
import sharedStyles from './admin-memory.module.css';
import styles from './McpConnections.module.css';
import { useToast } from './components/ui/ToastProvider.jsx';
import Grid from './components/ui/Grid.jsx';
import EmptyState from './components/ui/EmptyState.jsx';
import ConfirmDialog from './components/ui/ConfirmDialog.jsx';

export default function McpConnections({ onBack }) {
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyName, setBusyName] = useState('');
  const [error, setError] = useState('');
  const [pendingDisconnect, setPendingDisconnect] = useState(null);
  const toast = useToast();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setConnections(await client.mcpConnections.list()); }
    catch (err) { setError(err.message || 'No se pudieron cargar las conexiones.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const url = new URL(window.location.href);
    const name = url.searchParams.get('mcp-oauth');
    if (!name) return;
    if (url.searchParams.get('status') === 'connected') toast.success(`${name} quedó conectado.`);
    else toast.error(`No se pudo completar la conexión de ${name}. Revisá la configuración del servidor e intentá de nuevo.`);
    url.searchParams.delete('mcp-oauth');
    url.searchParams.delete('status');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [toast]);

  async function connect(name) {
    setBusyName(name);
    try { window.location.assign(await client.mcpConnections.authorize(name)); }
    catch (err) { toast.error(err.message || `No se pudo conectar ${name}.`); setBusyName(''); }
  }

  async function disconnect(name) {
    setBusyName(name);
    setPendingDisconnect(null);
    try {
      await client.mcpConnections.disconnect(name);
      toast.success(`${name} quedó desconectado de Runtime.`);
      await refresh();
    } catch (err) { toast.error(err.message || `No se pudo desconectar ${name}.`); }
    finally { setBusyName(''); }
  }

  return (
    <main className={`${sharedStyles.page} ${styles.mcpPage}`}>
      <header className={`${sharedStyles.pageHeader} ${styles.mcpHeader}`}>
        <div>
          <p className={sharedStyles.pageEyebrow}>INTEGRACIONES</p>
          <h1>Conexiones MCP</h1>
          <p className={styles.intro}>Conectá tu cuenta a los servidores MCP que tengan OAuth configurado en Runtime. Las credenciales se guardan cifradas y no se envían al navegador.</p>
        </div>
        <button type="button" className={sharedStyles.secondaryButton} onClick={onBack}>Volver al chat</button>
      </header>

      {error && <div className={`${sharedStyles.error} ${styles.error}`} role="alert">{error}</div>}
      {loading ? <p className={styles.state} role="status">Consultando conexiones…</p> : connections.length === 0 ? (
        <EmptyState
          title="No hay conexiones OAuth configuradas"
          hint="Configurá OAuth dentro de la entrada del servidor en Administración → Runtime → MCP."
        />
      ) : (
        <Grid
          items={connections}
          renderCard={connection => (
            <section className={`${sharedStyles.surface} ${styles.card}`} key={connection.name} aria-busy={busyName === connection.name}>
              <div>
                <h2>{connection.name}</h2>
                {connection.connected
                  ? <p>{connection.account ? <>Conectado como <strong>{connection.account}</strong></> : 'Conectado'}{connection.expiresAt ? <> · vence {new Date(connection.expiresAt).toLocaleString()}</> : null}</p>
                  : <p>No hay una cuenta conectada para este servidor.</p>}
              </div>
              <div className={styles.cardActions}>
                {connection.connected
                  ? <button type="button" className={sharedStyles.secondaryButton} onClick={() => setPendingDisconnect(connection.name)} disabled={Boolean(busyName)}>Desconectar</button>
                  : <button type="button" className={sharedStyles.primaryButton} onClick={() => connect(connection.name)} disabled={Boolean(busyName)}>Conectar</button>}
              </div>
            </section>
          )}
        />
      )}
      {!loading && connections.length > 0 && <p className={styles.footnote}>Desconectar elimina las credenciales guardadas en Runtime; la revocación del grant depende del proveedor OAuth.</p>}

      {pendingDisconnect && (
        <ConfirmDialog
          title={`Desconectar ${pendingDisconnect}`}
          message="Se eliminan las credenciales guardadas en Runtime. Para volver a usar el servidor vas a tener que conectar de nuevo. La revocación del grant depende del proveedor OAuth."
          confirmLabel="Desconectar"
          danger
          busy={Boolean(busyName)}
          onConfirm={() => disconnect(pendingDisconnect)}
          onCancel={() => setPendingDisconnect(null)}
        />
      )}
    </main>
  );
}
