import { useEffect, useState } from 'react';
import uiStyles from './ui.module.css';

const DAY_ORDER = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const DAY_LABELS = { MONDAY: 'L', TUESDAY: 'M', WEDNESDAY: 'X', THURSDAY: 'J', FRIDAY: 'V', SATURDAY: 'S', SUNDAY: 'D' };

export function describeCron(cron) {
  const parts = String(cron || '').trim().split(/\s+/);
  if (parts.length !== 5) return 'Formato: min hora día-mes mes día-semana (5 campos)';
  const [min, hour, , , dow] = parts;
  const time = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
  if (hour.startsWith('*/')) return `Cada ${hour.slice(2)} hs`;
  if (dow === '1-5') return `Días de semana a las ${time}`;
  if (dow === '*') return `Todos los días a las ${time}`;
  if (/^[0-7](,[0-7])*$/.test(dow)) {
    const names = dow.split(',').map(d => ({ '0': 'dom', '7': 'dom', '1': 'lun', '2': 'mar', '3': 'mié', '4': 'jue', '5': 'vie', '6': 'sáb' }[d])).filter(Boolean);
    return `Semanal (${names.join(', ')}) a las ${time}`;
  }
  return `Programado a las ${time}`;
}

function buildCron({ mode, intervalHours, time, days }) {
  const [h, m] = time.split(':').map(Number);
  const min = m || 0;
  if (mode === 'interval') return `0 */${intervalHours} * * *`;
  if (mode === 'daily') return `${min} ${h} * * *`;
  if (mode === 'weekdays') return `${min} ${h} * * 1-5`;
  if (mode === 'weekly') {
    const dow = days.length ? days.map(d => DAY_ORDER.indexOf(d) + 1).join(',') : '1';
    return `${min} ${h} * * ${dow}`;
  }
  return null;
}

export default function CronBuilder({ value, onChange }) {
  const [mode, setMode] = useState('interval');
  const [intervalHours, setIntervalHours] = useState(4);
  const [time, setTime] = useState('09:00');
  const [days, setDays] = useState(['MONDAY']);
  const [advanced, setAdvanced] = useState(false);
  // Evita pisar el cron cargado al editar: solo sincroniza después de tocar el asistente.
  const [touched, setTouched] = useState(false);

  const generated = buildCron({ mode, intervalHours, time, days });

  useEffect(() => {
    if (!advanced && touched && generated) onChange(generated);
  }, [advanced, touched, generated]);

  const touch = () => setTouched(true);

  if (advanced) {
    return (
      <div>
        <input className={uiStyles.input} value={value} onChange={e => onChange(e.target.value)} placeholder="0 */4 * * 1-5" />
        <p className={uiStyles.hint}>{describeCron(value)}</p>
        <button type="button" className={uiStyles.linkButton} onClick={() => setAdvanced(false)}>Usar el asistente</button>
      </div>
    );
  }

  return (
    <div>
      <select className={uiStyles.input} value={mode} onChange={e => { touch(); setMode(e.target.value); }}>
        <option value="interval">Cada ciertas horas</option>
        <option value="daily">Todos los días</option>
        <option value="weekdays">Días de semana</option>
        <option value="weekly">Días específicos</option>
      </select>
      {mode === 'interval' && (
        <select className={uiStyles.input} value={intervalHours} onChange={e => { touch(); setIntervalHours(Number(e.target.value)); }}>
          {[1, 2, 4, 6, 8, 12].map(h => <option key={h} value={h}>Cada {h} horas</option>)}
        </select>
      )}
      {mode !== 'interval' && (
        <input className={uiStyles.input} type="time" value={time} onChange={e => { touch(); setTime(e.target.value); }} />
      )}
      {mode === 'weekly' && (
        <div className={uiStyles.dayPicker}>
          {DAY_ORDER.map(day => (
            <button
              key={day}
              type="button"
              className={`${uiStyles.dayChip} ${days.includes(day) ? uiStyles.dayChipActive : ''}`}
              onClick={() => { touch(); setDays(current => current.includes(day) ? current.filter(d => d !== day) : [...current, day]); }}
            >
              {DAY_LABELS[day]}
            </button>
          ))}
        </div>
      )}
      <p className={uiStyles.hint}>{describeCron(value)}</p>
      <button type="button" className={uiStyles.linkButton} onClick={() => setAdvanced(true)}>Modo avanzado (cron)</button>
    </div>
  );
}
