import { useState, useMemo, useEffect } from 'react';
import { Link } from 'react-router';
import { Plus, Pencil, Trash2, Layers, AlertTriangle, Check, ArrowRight } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { getShifts, getOperators, deleteShift, setShiftCashCollected, getCurrentShiftHandoff, createShiftHandoff, cancelShiftHandoff } from '../lib/storage';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './ui/alert-dialog';
import { formatCurrency, formatLiters } from '../lib/calculations';
import { Operator, Shift, ShiftHandoff, SHIFT_TYPE_LABELS } from '../types';
import { getCurrentUser } from '../lib/auth';

export function ShiftJournal() {
  const currentUser = getCurrentUser();
  const isAdmin = currentUser.role !== 'OPERATOR';
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [selectedOperator, setSelectedOperator] = useState<string>('all');

  const [operators, setOperators] = useState<Operator[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [collectionShift, setCollectionShift] = useState<Shift | null>(null);
  const [cashReceived, setCashReceived] = useState('');
  const [voucherReceived, setVoucherReceived] = useState('');
  const [updatingCollection, setUpdatingCollection] = useState(false);
  const [handoff, setHandoff] = useState<ShiftHandoff>();
  const [handoffShift, setHandoffShift] = useState<Shift | null>(null);
  const [handoffTarget, setHandoffTarget] = useState('');
  const [handoffLoading, setHandoffLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getOperators(), getShifts(), getCurrentShiftHandoff()])
      .then(([ops, shs, currentHandoff]) => {
        if (cancelled) return;
        setOperators(ops);
        setShifts(currentUser.role === 'OPERATOR'
          ? shs.filter(shift => shift.operatorId === currentUser.operatorId)
          : shs);
        setHandoff(currentHandoff);
      })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Ошибка загрузки'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const monthOptions = useMemo(() => {
    const options = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const label = date.toLocaleDateString('ru-RU', { year: 'numeric', month: 'long' });
      options.push({ value, label });
    }
    return options;
  }, []);

  const filteredShifts = useMemo(() => {
    return shifts.filter(shift => {
      const shiftMonth = shift.startDate.substring(0, 7);
      const matchesMonth = shiftMonth === selectedMonth;
      const matchesOperator = selectedOperator === 'all' || shift.operatorId === selectedOperator;
      return matchesMonth && matchesOperator;
    }).sort((a, b) => {
      return `${a.startDate} ${a.startTime}`.localeCompare(`${b.startDate} ${b.startTime}`);
    });
  }, [shifts, selectedMonth, selectedOperator]);

  // Id смен, участвующих хотя бы в одном пересечении по времени. Сверяем весь
  // журнал, иначе метка исчезает при фильтре по оператору или месяцу.
  const overlapIds = useMemo(() => {
    const ms = (d: string, t: string) => new Date(`${d}T${t}`).getTime();
    const ids = new Set<string>();
    for (let i = 0; i < shifts.length; i++) {
      for (let j = i + 1; j < shifts.length; j++) {
        const a = shifts[i], b = shifts[j];
        const as = ms(a.startDate, a.startTime), ae = ms(a.endDate, a.endTime);
        const bs = ms(b.startDate, b.startTime), be = ms(b.endDate, b.endTime);
        if (!(ae > as) || !(be > bs)) continue;
        if (as <= be && bs <= ae) { ids.add(a.id); ids.add(b.id); }
      }
    }
    return ids;
  }, [shifts]);

  const handleDelete = async (id: string) => {
    if (!confirm('Удалить смену?')) return;
    try {
      await deleteShift(id);
      setShifts(prev => prev.filter(s => s.id !== id));
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Не удалось удалить смену');
    }
  };

  const confirmCollection = async () => {
    if (!collectionShift) return;
    const received = Number(cashReceived);
    if (!collectionShift.cashCollected && (!cashReceived.trim() || !Number.isFinite(received) || received < 0)) {
      setError('Укажите фактически принятую сумму');
      return;
    }
    const receivedVouchers = Number(voucherReceived);
    if (!collectionShift.cashCollected && voucherLitersOf(collectionShift) > 0
      && (!voucherReceived.trim() || !Number.isFinite(receivedVouchers) || receivedVouchers < 0)) {
      setError('Укажите фактически принятые талоны');
      return;
    }
    setUpdatingCollection(true);
    try {
      const updated = await setShiftCashCollected(
        collectionShift.id,
        !collectionShift.cashCollected,
        collectionShift.cashCollected ? undefined : received,
        collectionShift.cashCollected || voucherLitersOf(collectionShift) <= 0 ? undefined : receivedVouchers,
      );
      setShifts(prev => prev.map(s => s.id === updated.id ? updated : s));
      setCollectionShift(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось обновить инкассацию');
    } finally { setUpdatingCollection(false); }
  };

  const getOperatorName = (id: string) => {
    return operators.find(op => op.id === id)?.name || 'Неизвестно';
  };

  // Старые смены могут прийти из API без значения талонов.
  const voucherLitersOf = (shift: Shift) => shift.voucherLiters ?? 0;

  const cashDebt = (shift: Shift) => shift.cashCollected
    ? Math.max(0, shift.totalCash - (shift.cashReceived ?? shift.totalCash))
    : Math.max(0, shift.totalCash);

  const voucherDebt = (shift: Shift) => shift.cashCollected
    ? Math.max(0, voucherLitersOf(shift) - (shift.voucherReceived ?? voucherLitersOf(shift)))
    : Math.max(0, voucherLitersOf(shift));

  const openCollection = (shift: Shift) => {
    setError('');
    setCashReceived(String(shift.cashReceived ?? shift.totalCash));
    setVoucherReceived(String(shift.voucherReceived ?? voucherLitersOf(shift)));
    setCollectionShift(shift);
  };

  // Totals for footer
  const totalLiters = filteredShifts.reduce((s, sh) => s + sh.totalLiters, 0);
  const totalKaspiQR = filteredShifts.reduce((s, sh) => s + (sh.kaspiQR ?? 0), 0);
  const totalHalykQR = filteredShifts.reduce((s, sh) => s + (sh.halykQR ?? 0), 0);
  const totalVoucherLiters = filteredShifts.reduce((s, sh) => s + voucherLitersOf(sh), 0);
  const totalCash = filteredShifts.reduce((s, sh) => s + sh.totalCash, 0);
  const totalCashDebt = filteredShifts.reduce((s, sh) => s + cashDebt(sh), 0);
  const totalVoucherDebt = filteredShifts.reduce((s, sh) => s + voucherDebt(sh), 0);
  const lastShift = useMemo(
    () => [...shifts].sort((a, b) => `${b.startDate} ${b.startTime}`.localeCompare(`${a.startDate} ${a.startTime}`))[0],
    [shifts]
  );
  const canTransfer = !!lastShift
    && (isAdmin || lastShift.operatorId === currentUser.operatorId)
    && !handoff;

  const openHandoff = () => {
    if (!lastShift) return;
    setHandoffShift(lastShift);
    setHandoffTarget(
      operators.find(op => op.active && op.id !== lastShift.operatorId)?.id
        ?? operators.find(op => op.active)?.id
        ?? ''
    );
  };

  const confirmHandoff = async () => {
    if (!handoffShift || !handoffTarget) return;
    setHandoffLoading(true);
    try {
      const created = await createShiftHandoff(handoffShift.id, handoffTarget);
      setHandoff(created);
      setHandoffShift(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось передать смену');
    } finally { setHandoffLoading(false); }
  };

  const handleCancelHandoff = async () => {
    if (!handoff || !confirm('Отменить передачу смены?')) return;
    try {
      await cancelShiftHandoff(handoff.id);
      setHandoff(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отменить передачу');
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-lg text-red-700" style={{ fontSize: '13px' }}>
          {error}
        </div>
      )}
      {loading && !error && (
        <div className="px-4 py-2.5 text-slate-500" style={{ fontSize: '13px' }}>Загрузка…</div>
      )}
      {/* Page header */}
      <div className="sticky top-12 lg:top-0 z-20 -mx-4 sm:-mx-6 -mt-2 px-4 sm:px-6 py-2 bg-[#f0f2f5]/95 backdrop-blur border-b border-[#d1d9e6]/70">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-slate-900" style={{ fontSize: '18px', fontWeight: 600 }}>Журнал смен</h1>
            <p className="text-slate-500 mt-0.5" style={{ fontSize: '12px' }}>
              {filteredShifts.length} смен{filteredShifts.length === 1 ? 'а' : filteredShifts.length < 5 ? 'ы' : ''} за период
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/shift/new">
              <Button disabled={!isAdmin && !!handoff} className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white h-8 px-3 whitespace-nowrap shadow-sm shadow-blue-900/10" style={{ fontSize: '13px' }}>
                <Plus className="size-3.5" />
                Новая смена
              </Button>
            </Link>
            {canTransfer && (
              <Button onClick={openHandoff} className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white h-8 px-3 whitespace-nowrap" style={{ fontSize: '13px' }}>
                <ArrowRight className="size-3.5" />
                Передать смену
              </Button>
            )}
          </div>
        </div>
      </div>

      {handoff && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-blue-900" style={{ fontSize: '13px' }}>
          <span>Смена передана оператору <strong>{handoff.toOperatorName}</strong>. Новая смена будет доступна после его заполнения.</span>
          {isAdmin && <Button variant="outline" onClick={handleCancelHandoff} className="h-8 border-red-200 text-red-700 hover:bg-red-50" style={{ fontSize: '12px' }}>Отменить передачу</Button>}
        </div>
      )}

      {/* Filters bar */}
      <div className="bg-white border border-[#d1d9e6] rounded-lg px-4 py-3 flex items-center gap-3 sm:gap-4 flex-wrap">
        <span className="text-slate-500 shrink-0" style={{ fontSize: '12px' }}>Фильтр:</span>
        <div className="flex items-center gap-3 flex-wrap w-full sm:w-auto">
          <Select value={selectedMonth} onValueChange={setSelectedMonth}>
            <SelectTrigger className="h-8 w-full sm:w-52 border-[#d1d9e6] bg-[#f8fafc]" style={{ fontSize: '13px' }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {monthOptions.map(option => (
                <SelectItem key={option.value} value={option.value} style={{ fontSize: '13px' }}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={selectedOperator} onValueChange={setSelectedOperator}>
            <SelectTrigger className="h-8 w-full sm:w-56 border-[#d1d9e6] bg-[#f8fafc]" style={{ fontSize: '13px' }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" style={{ fontSize: '13px' }}>Все операторы</SelectItem>
              {operators.filter(op => op.active).map(op => (
                <SelectItem key={op.id} value={op.id} style={{ fontSize: '13px' }}>
                  {op.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Table */}
      {filteredShifts.length === 0 ? (
        <div className="bg-white border border-[#d1d9e6] rounded-lg p-16 text-center">
          <Layers className="size-10 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500" style={{ fontSize: '14px' }}>Нет смен за выбранный период</p>
          <Link to="/shift/new">
            <Button className="mt-4 gap-1.5 bg-blue-600 hover:bg-blue-700 text-white h-8 px-3" style={{ fontSize: '13px' }}>
              <Plus className="size-3.5" />
              Добавить первую смену
            </Button>
          </Link>
        </div>
      ) : (
        <div className="bg-white border border-[#d1d9e6] rounded-lg">
          <div className="journal-table-wrap">
          <table className="journal-table w-full border-separate border-spacing-0 min-w-[1160px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-[#d1d9e6]">
                <th className="px-4 py-2.5 text-left text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Начало / Конец
                </th>
                <th className="px-4 py-2.5 text-left text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Оператор
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Реализация (л)
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  <span className="text-red-700">KASPI QR</span>
                </th>
                <th className="px-4 py-2.5 text-right text-emerald-700 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  HALYK QR
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Наличными (₸)
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Долг (₸)
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Талоны (л)
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Долг талонов (л)
                </th>
                <th className="px-4 py-2.5 text-center text-slate-500 border-r border-[#edf0f5]" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  Инкассация
                </th>
                <th className="px-4 py-2.5 text-right text-slate-500" style={{ fontSize: '11px', fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  &nbsp;
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredShifts.map((shift, idx) => (
                <tr
                  key={shift.id}
                  className={`
                    border-b border-[#edf0f5] hover:bg-[#f8fafc] transition-colors
                    ${idx === filteredShifts.length - 1 ? 'border-b-0' : ''}
                  `}
                >
                  <td className="px-4 py-2.5 border-r border-[#edf0f5]">
                    <div className="space-y-0.5 font-mono" style={{ fontSize: '12px' }}>
                      <div>
                        <span className="mr-1.5 text-[10px] font-sans uppercase tracking-wide text-slate-400">Начало</span>
                        <span className="text-slate-900">{shift.startDate.split('-').reverse().join('.')}</span>
                        <span className="ml-1.5 text-slate-500">{shift.startTime}</span>
                      </div>
                      <div>
                        <span className="mr-1.5 text-[10px] font-sans uppercase tracking-wide text-slate-400">Конец</span>
                        <span className="text-slate-900">{shift.endDate.split('-').reverse().join('.')}</span>
                        <span className="ml-1.5 text-slate-500">{shift.endTime}</span>
                      </div>
                    </div>
                    {shift.shiftType && (
                      <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-600" style={{ fontSize: '10px', fontWeight: 600 }}>
                        {SHIFT_TYPE_LABELS[shift.shiftType]}
                      </span>
                    )}
                    {overlapIds.has(shift.id) && (
                      <span
                        className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 align-middle"
                        style={{ fontSize: '10px', fontWeight: 600 }}
                        title="Пересечение по времени с другой сменой"
                      >
                        <AlertTriangle className="size-3" />
                        Пересечение
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-700 border-r border-[#edf0f5]" style={{ fontSize: '13px' }}>
                    {getOperatorName(shift.operatorId)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-900 border-r border-[#edf0f5]" style={{ fontSize: '13px' }}>
                    {formatLiters(shift.totalLiters)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-red-700 border-r border-[#edf0f5]" style={{ fontSize: '13px' }}>
                    {formatCurrency(shift.kaspiQR ?? 0)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-emerald-700 border-r border-[#edf0f5]" style={{ fontSize: '13px' }}>
                    {formatCurrency(shift.halykQR ?? 0)}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] ${shift.totalCash < 0 ? 'text-red-600' : 'text-slate-900'}`} style={{ fontSize: '13px' }}>
                    {formatCurrency(shift.totalCash)}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] ${cashDebt(shift) > 0 ? 'bg-red-50 text-red-700 font-semibold' : 'text-slate-500'}`} style={{ fontSize: '13px' }}>
                    {formatCurrency(cashDebt(shift))}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-900 border-r border-[#edf0f5]" style={{ fontSize: '13px', fontWeight: 500 }}>
                    {formatLiters(voucherLitersOf(shift))}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] ${voucherDebt(shift) > 0 ? 'bg-red-50 text-red-700 font-semibold' : 'text-slate-500'}`} style={{ fontSize: '13px' }}>
                    {formatLiters(voucherDebt(shift))}
                  </td>
                   <td className="px-4 py-2.5 text-center border-r border-[#edf0f5]">
                    {isAdmin && <button type="button" onClick={() => openCollection(shift)}
                      aria-label={shift.cashCollected ? 'Отменить отметку инкассации' : 'Отметить инкассацию'}
                      className={`inline-flex size-5 items-center justify-center rounded border transition-colors ${shift.cashCollected ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700' : 'border-slate-300 text-transparent hover:border-blue-500 hover:bg-blue-50'}`}>
                      <Check className="size-3.5" strokeWidth={3} />
                    </button>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                     <div className="flex items-center justify-end gap-1">
                       {isAdmin && <Link to={`/shift/${shift.id}`}>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-blue-600 hover:text-blue-700 hover:bg-blue-50" style={{ fontSize: '12px' }}>
                          <Pencil className="size-3 mr-1" />
                          Открыть
                        </Button>
                       </Link>}
                       {isAdmin && <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(shift.id)}
                        className="h-7 w-7 p-0 text-slate-400 hover:text-red-600 hover:bg-red-50"
                       >
                         <Trash2 className="size-3.5" />
                       </Button>}
                       {!isAdmin && <span className="text-slate-400" style={{ fontSize: '11px' }}>Только просмотр</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            {/* Summary footer */}
            <tfoot>
              <tr className="bg-[#f0f2f5] border-t-2 border-[#d1d9e6]">
                <td className="px-4 py-2.5 border-r border-[#edf0f5] text-slate-500" style={{ fontSize: '11px', fontWeight: 600, textTransform: 'uppercase' }}>
                  Итого за период
                </td>
                <td className="px-4 py-2.5 border-r border-[#edf0f5] text-slate-500" style={{ fontSize: '12px' }}>
                  {filteredShifts.length} смен
                </td>
                <td className="px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] text-slate-900" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatLiters(totalLiters)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] text-red-800" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatCurrency(totalKaspiQR)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-emerald-800 border-r border-[#edf0f5]" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatCurrency(totalHalykQR)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] text-slate-900" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatCurrency(totalCash)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-red-800 bg-red-50/60 border-r border-[#edf0f5]" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatCurrency(totalCashDebt)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono border-r border-[#edf0f5] text-slate-900" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatLiters(totalVoucherLiters)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-red-800 bg-red-50/60 border-r border-[#edf0f5]" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {formatLiters(totalVoucherDebt)}
                </td>
                <td className="px-4 py-2.5 border-r border-[#edf0f5]" />
                <td className="px-4 py-2.5" />
              </tr>
            </tfoot>
          </table>
          </div>
        </div>
      )}
      <AlertDialog open={!!collectionShift} onOpenChange={open => !open && !updatingCollection && setCollectionShift(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{collectionShift?.cashCollected ? 'Отменить инкассацию?' : 'Подтвердить инкассацию?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {collectionShift?.cashCollected ? 'Отметка будет снята: смена снова появится как неинкассированная.' : `По расчёту смены: ${collectionShift ? formatCurrency(collectionShift.totalCash) : ''}. Укажите фактически принятую сумму.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {collectionShift && !collectionShift.cashCollected && (
            <div className="space-y-3">
              <div>
                <label htmlFor="cash-received" className="text-slate-600" style={{ fontSize: '12px' }}>Фактически принято, ₸</label>
                <Input
                  id="cash-received"
                  type="number"
                  min="0"
                  max={Math.max(0, collectionShift?.totalCash ?? 0)}
                  step="0.01"
                  value={cashReceived}
                  onChange={event => setCashReceived(event.target.value)}
                  className="mt-1 h-8 border-[#d1d9e6] bg-[#f8fafc]"
                />
              </div>
              {voucherLitersOf(collectionShift) > 0 && (
                <div>
                  <label htmlFor="voucher-received" className="text-slate-600" style={{ fontSize: '12px' }}>Фактически принято талонов, л</label>
                  <Input
                    id="voucher-received"
                    type="number"
                    min="0"
                    max={voucherLitersOf(collectionShift)}
                    step="0.01"
                    value={voucherReceived}
                    onChange={event => setVoucherReceived(event.target.value)}
                    className="mt-1 h-8 border-[#d1d9e6] bg-[#f8fafc]"
                  />
                </div>
              )}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updatingCollection}>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={confirmCollection} disabled={updatingCollection} className="bg-blue-600 hover:bg-blue-700">
              {updatingCollection ? 'Сохранение...' : 'Подтвердить'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!handoffShift} onOpenChange={open => !open && !handoffLoading && setHandoffShift(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Передать следующую смену</AlertDialogTitle>
            <AlertDialogDescription>После передачи только выбранный оператор сможет заполнить новую смену.</AlertDialogDescription>
          </AlertDialogHeader>
          <div>
            <label htmlFor="handoff-target" className="text-slate-600" style={{ fontSize: '12px' }}>Оператор</label>
            <Select value={handoffTarget} onValueChange={setHandoffTarget}>
              <SelectTrigger id="handoff-target" className="mt-1 h-8 border-[#d1d9e6] bg-[#f8fafc]" style={{ fontSize: '13px' }}><SelectValue placeholder="Выберите оператора" /></SelectTrigger>
              <SelectContent>
                {operators.filter(op => op.active).map(op => <SelectItem key={op.id} value={op.id} style={{ fontSize: '13px' }}>{op.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={handoffLoading}>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={confirmHandoff} disabled={handoffLoading || !handoffTarget} className="bg-emerald-600 hover:bg-emerald-700">
              {handoffLoading ? 'Передача...' : 'Передать'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
