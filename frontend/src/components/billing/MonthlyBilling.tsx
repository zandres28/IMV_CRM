import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    Box,
    Paper,
    Typography,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Button,
    Chip,
    Select,
    MenuItem,
    FormControl,
    InputLabel,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    TextField,
    Grid,
    Card,
    CardContent,
    Alert,
    IconButton,
    Tooltip,
    TablePagination,
    Checkbox,
    Snackbar,
    Accordion,
    AccordionSummary,
    AccordionDetails,
    List,
    ListItem,
    ListItemText,
    ListItemIcon,
    FormControlLabel,
    useMediaQuery,
    useTheme
} from '@mui/material';
import { formatLocalDate, toInputDateString } from '../../utils/dateUtils';
import {
    Refresh as RefreshIcon,
    Payment as PaymentIcon,
    Visibility as VisibilityIcon,
    Search as SearchIcon,
    Clear as ClearIcon,
    ExpandMore as ExpandMoreIcon,
    NotificationsActive as ReminderOnIcon,
    NotificationsOff as ReminderOffIcon,
    CalendarMonth as CalendarMonthIcon,
    Block as BlockIcon,
    DeleteForever as DeleteIcon,
    Restore as RestoreIcon,
    History as HistoryIcon,
    PictureAsPdf as PictureAsPdfIcon
} from '@mui/icons-material';
import MonthlyBillingService, { Payment, BillingStats, PaymentStatusHistoryEntry } from '../../services/MonthlyBillingService';

const MONTHS = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

const MonthlyBilling: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const currentDate = new Date();
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

    // Init state from URL params if available
    const urlMonth = searchParams.get('month');
    const urlYear = searchParams.get('year');
    const initialMonth = (urlMonth && MONTHS.includes(urlMonth)) ? urlMonth : MONTHS[currentDate.getMonth()];
    const initialYear = urlYear ? parseInt(urlYear) : currentDate.getFullYear();

    const [selectedMonth, setSelectedMonth] = useState(initialMonth);
    const [selectedYear, setSelectedYear] = useState(initialYear);
    // Modal de selección de mes: se muestra antes de cargar la facturación
    // si la URL NO trae month/year. Si ya vienen por URL, se salta.
    const hasUrlPeriod = Boolean(urlMonth && MONTHS.includes(urlMonth) && urlYear);
    const [monthDialogOpen, setMonthDialogOpen] = useState(!hasUrlPeriod);
    const [draftMonth, setDraftMonth] = useState(initialMonth);
    const [draftYear, setDraftYear] = useState(initialYear);
    const [payments, setPayments] = useState<Payment[]>([]);
    const [stats, setStats] = useState<BillingStats | null>(null);
    const [loading, setLoading] = useState(false);
    const [filterStatus, setFilterStatus] = useState<string>('all');
    const [filterReminder, setFilterReminder] = useState<'all' | 'sent' | 'not_sent'>('all');
    const [downloadingStatementId, setDownloadingStatementId] = useState<number | null>(null);
    const [viewMode, setViewMode] = useState<'month' | 'cumulative'>('month');
    const [searchTerm, setSearchTerm] = useState('');
    const [billingComponentFilter, setBillingComponentFilter] = useState<'all' | 'servicePlan' | 'additionalServices' | 'products' | 'installations'>('all');
    
    const filteredPayments = payments.filter(payment => {
        if (!payment.client) return false; // Skip orphan payments
        if (filterReminder === 'sent' && !payment.reminderSent) return false;
        if (filterReminder === 'not_sent' && payment.reminderSent) return false;
        if (searchTerm) {
            const searchLower = searchTerm.toLowerCase();
            const clientMatch = (
                (payment.client.fullName || '').toLowerCase().includes(searchLower) ||
                (payment.client.identificationNumber || '').includes(searchLower)
            );
            if (!clientMatch) return false;
        }

        // Aplicar filtro de componente de facturación (de las tarjetas)
        if (billingComponentFilter !== 'all') {
            switch (billingComponentFilter) {
                case 'servicePlan':
                    if (Number(payment.servicePlanAmount || 0) === 0) return false;
                    break;
                case 'additionalServices':
                    if (Number(payment.additionalServicesAmount || 0) === 0) return false;
                    break;
                case 'products':
                    if (Number(payment.productInstallmentsAmount || 0) === 0) return false;
                    break;
                case 'installations':
                    // Mostrar clientes con instalaciones activas (cualquiera que tenga plan)
                    if (Number(payment.servicePlanAmount || 0) === 0 && !payment.client?.installations?.some(i => i.isActive)) return false;
                    break;
                default:
                    break;
            }
        }

        return true;
    });

    // Pagination
    const [page, setPage] = useState(0);
    const [rowsPerPage, setRowsPerPage] = useState(10);

    // Selección múltiple
    const [selectedPaymentIds, setSelectedPaymentIds] = useState<number[]>([]);
    const allSelected = selectedPaymentIds.length > 0 && selectedPaymentIds.length === filteredPayments.length;
    const someSelected = selectedPaymentIds.length > 0 && selectedPaymentIds.length < filteredPayments.length;
    
    // Snackbar feedback
    const [snackbar, setSnackbar] = useState<{ open: boolean; message: string; severity: 'success' | 'error' }>(
        { open: false, message: '', severity: 'success' }
    );

    // Dialog para confirmación de cambio masivo
    const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
    const [bulkPaymentMethod, setBulkPaymentMethod] = useState('');
    const [bulkPaymentDate, setBulkPaymentDate] = useState(toInputDateString(new Date()));

    // Dialog para registrar pago
    const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
    const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
    const [paymentMethod, setPaymentMethod] = useState('');
    const [paymentDate, setPaymentDate] = useState(toInputDateString(new Date()));
    const [paymentNotes, setPaymentNotes] = useState('');
    const [extraInstallmentIds, setExtraInstallmentIds] = useState<number[]>([]);
    const [includeMonthInstallments, setIncludeMonthInstallments] = useState(true);

    // Dialog para detalle
    const [detailDialogOpen, setDetailDialogOpen] = useState(false);

    // Dialog de anulación / reversión con motivo obligatorio
    const [statusDialogOpen, setStatusDialogOpen] = useState(false);
    const [statusDialogMode, setStatusDialogMode] = useState<'anular' | 'reactivar'>('anular');
    const [statusTarget, setStatusTarget] = useState<Payment | null>(null);
    const [statusReason, setStatusReason] = useState('');
    const [statusSaving, setStatusSaving] = useState(false);

    // Historial de cambios de estado de la factura en detalle
    const [statusHistory, setStatusHistory] = useState<PaymentStatusHistoryEntry[]>([]);

    const handleUpdateReminderStatus = async (clientIds: number[], sent: boolean) => {
        try {
            setLoading(true);
            const result = await MonthlyBillingService.setReminderStatus(clientIds, sent, selectedMonth, selectedYear);
            setSnackbar({ 
                open: true, 
                message: result?.message || (sent ? 'Recordatorios marcados como enviados' : 'Recordatorios reseteados (habilitados para envío)'), 
                severity: 'success' 
            });
            await loadBillingData();
        } catch (error: any) {
            console.error(error);
            const msg = error?.response?.data?.message || error?.message || 'Error actualizando estado';
            setSnackbar({ open: true, message: msg, severity: 'error' });
        } finally {
            setLoading(false);
        }
    };

    const loadBillingData = useCallback(async () => {
        setLoading(true);
        try {
            const status = filterStatus === 'all' ? undefined : filterStatus;
            const data = await MonthlyBillingService.getMonthlyBilling(selectedMonth, selectedYear, status, viewMode);
            setPayments(data.payments.map(payment => ({
                ...payment,
                reminderSent: Boolean(payment.reminderSent)
            })));
            setStats(data.stats);
        } catch (error) {
            console.error('Error cargando datos de facturación:', error);
        } finally {
            setLoading(false);
        }
    }, [selectedMonth, selectedYear, filterStatus, viewMode]);

    useEffect(() => {
        // No cargar la facturación hasta que se confirme el mes en el modal (salvo URL params)
        if (!monthDialogOpen) {
            loadBillingData();
        }
    }, [loadBillingData, monthDialogOpen]);

    const handleConfirmPeriod = () => {
        setSelectedMonth(draftMonth);
        setSelectedYear(draftYear);
        setMonthDialogOpen(false);
    };

    // Limpiar selección al cambiar filtros
    useEffect(() => {
        setSelectedPaymentIds([]);
    }, [selectedMonth, selectedYear, filterStatus, filterReminder, searchTerm, billingComponentFilter]);

    const handleClearFilters = () => {
        setSearchTerm('');
        setFilterStatus('all');
        setFilterReminder('all');
        setBillingComponentFilter('all');
        setPage(0);
    };

    const handleReminderFilterChange = (value: 'all' | 'sent' | 'not_sent') => {
        setFilterReminder(value);
    };

    const handleGenerateBilling = async () => {
        if (window.confirm(`¿Generar cobros para ${selectedMonth} ${selectedYear}?`)) {
            setLoading(true);
            try {
                await MonthlyBillingService.generateMonthlyBilling(selectedMonth, selectedYear);
                alert('Cobros generados exitosamente');
                loadBillingData();
            } catch (error) {
                console.error('Error generando cobros:', error);
                alert('Error generando cobros');
            } finally {
                setLoading(false);
            }
        }
    };

    const handleOpenPaymentDialog = async (payment: Payment) => {
        try {
            // Cargar detalle completo para tener acceso a productos y cuotas
            const detail = await MonthlyBillingService.getPaymentDetail(payment.id);
            setSelectedPayment(detail);
            setPaymentMethod('');
            setPaymentDate(toInputDateString(new Date()));
            setPaymentNotes('');
            setExtraInstallmentIds([]);
            setIncludeMonthInstallments(true);
            setPaymentDialogOpen(true);
        } catch (error) {
            console.error('Error cargando detalle para pago:', error);
            // Fallback al pago básico si falla el detalle
            setSelectedPayment(payment);
            setPaymentDialogOpen(true);
        }
    };

    const handleRegisterPayment = async () => {
        if (!selectedPayment || !paymentMethod) {
            alert('Debe seleccionar un método de pago');
            return;
        }

        try {
            // Calcular total incluyendo extras
            const extraAmount = selectedPayment.client?.productsSold?.flatMap(p => p.installmentPayments || [])
                .filter(i => extraInstallmentIds.includes(i.id))
                .reduce((sum, i) => sum + Number(i.amount), 0) || 0;

            // Si no se incluyen las cuotas del mes, el total parte del servicio + adicionales (sin cuotas)
            const baseAmount = includeMonthInstallments
                ? Number(selectedPayment.amount)
                : Number(selectedPayment.amount) - Number(selectedPayment.productInstallmentsAmount || 0);

            const totalAmount = baseAmount + extraAmount;

            await MonthlyBillingService.registerPayment(selectedPayment.id, {
                paymentDate,
                paymentMethod,
                amount: totalAmount,
                notes: paymentNotes,
                extraInstallmentIds,
                includeMonthInstallments
            });
            alert('Pago registrado exitosamente');
            setPaymentDialogOpen(false);
            loadBillingData();
        } catch (error) {
            console.error('Error registrando pago:', error);
            alert('Error registrando pago');
        }
    };

    const fetchStatusHistory = async (paymentId: number): Promise<PaymentStatusHistoryEntry[]> => {
        try {
            const history = await MonthlyBillingService.getPaymentStatusHistory(paymentId);
            setStatusHistory(history || []);
            return history || [];
        } catch (error) {
            console.error('Error cargando historial de estados:', error);
            setStatusHistory([]);
            return [];
        }
    };

    // Abre el diálogo de anulación (o de reversión) pidiendo el motivo
    const handleAnularPayment = async (payment: Payment, mode: 'anular' | 'reactivar' = 'anular') => {
        setStatusTarget(payment);
        setStatusDialogMode(mode);
        setStatusReason('');
        setStatusDialogOpen(true);
        await fetchStatusHistory(payment.id);
    };

    const handleConfirmStatusChange = async () => {
        if (!statusTarget) return;
        const reason = statusReason.trim();
        if (!reason) {
            setSnackbar({ open: true, message: 'Debes indicar el motivo.', severity: 'error' });
            return;
        }

        setStatusSaving(true);
        try {
            if (statusDialogMode === 'anular') {
                await MonthlyBillingService.updatePaymentStatus(statusTarget.id, 'anulado', undefined, reason);
            } else {
                // Reversión trazada: vuelve al estado que tenía antes de la última anulación
                const history = statusHistory.length ? statusHistory : await fetchStatusHistory(statusTarget.id);
                const lastAnnulment = history.find(h => h.newStatus === 'anulado');
                const restoreTo = lastAnnulment?.previousStatus || 'pendiente';
                await MonthlyBillingService.updatePaymentStatus(statusTarget.id, restoreTo, undefined, reason);
            }
            setStatusDialogOpen(false);
            setDetailDialogOpen(false);
            setSnackbar({
                open: true,
                message: statusDialogMode === 'anular' ? 'Factura anulada' : 'Factura reactivada',
                severity: 'success'
            });
            await loadBillingData();
        } catch (error: any) {
            const msg = error?.response?.data?.message || 'Error actualizando el estado de la factura';
            setSnackbar({ open: true, message: msg, severity: 'error' });
        } finally {
            setStatusSaving(false);
        }
    };

    const handleDeletePayment = async (payment: Payment) => {
        if (!window.confirm(`¿ELIMINAR definitivamente el pago de ${payment.client?.fullName} por ${formatCurrency(payment.amount)} (${payment.paymentMonth} ${payment.paymentYear})? Esta acción no se puede deshacer.`)) return;
        try {
            await MonthlyBillingService.deletePayment(payment.id);
            alert('Pago eliminado');
            setDetailDialogOpen(false);
            loadBillingData();
        } catch (error) {
            console.error('Error eliminando pago:', error);
            alert('Error eliminando pago');
        }
    };

    const handleDownloadStatement = async (payment: Payment) => {
        if (!payment.client) return;
        setDownloadingStatementId(payment.id);
        try {
            const blob = await MonthlyBillingService.getPaymentStatementPdf(
                payment.client.id,
                payment.paymentMonth,
                payment.paymentYear
            );
            // Si el backend devolvió un JSON de error (p.ej. cliente sin instalaciones activas), el blob es JSON
            if (blob.type && blob.type.includes('application/json')) {
                const text = await blob.text();
                let msg = 'No se pudo generar la cuenta de cobro';
                try {
                    const parsed = JSON.parse(text);
                    msg = parsed.error || msg;
                } catch { /* ignorar */ }
                throw new Error(msg);
            }
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `CuentaCobro-${payment.client.id}-${payment.paymentMonth}-${payment.paymentYear}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        } catch (error: any) {
            setSnackbar({
                open: true,
                message: (error?.response?.data?.error) || error?.message || 'Error generando la cuenta de cobro',
                severity: 'error',
            });
        } finally {
            setDownloadingStatementId(null);
        }
    };

    const handleOpenDetailDialog = async (payment: Payment) => {
        try {
            const [detail] = await Promise.all([
                MonthlyBillingService.getPaymentDetail(payment.id),
                fetchStatusHistory(payment.id)
            ]);
            setSelectedPayment(detail);
            setDetailDialogOpen(true);
        } catch (error) {
            console.error('Error obteniendo detalle:', error);
        }
    };

    // Selección múltiple
    const toggleSelectAll = () => {
        if (allSelected) {
            setSelectedPaymentIds([]);
        } else {
            // Seleccionar todos los pagos filtrados (sin importar estado)
            const allIds = filteredPayments.map(p => p.id);
            setSelectedPaymentIds(allIds);
        }
    };

    const toggleSelectOne = (paymentId: number, status: string) => {
        setSelectedPaymentIds(prev => 
            prev.includes(paymentId) 
                ? prev.filter(id => id !== paymentId) 
                : [...prev, paymentId]
        );
    };

    // Abrir diálogo de confirmación
    const handleOpenBulkDialog = () => {
        setBulkPaymentMethod('');
        setBulkPaymentDate(toInputDateString(new Date()));
        setBulkDialogOpen(true);
    };

    // Marcar pagados en lote
    const handleBulkMarkPaid = async () => {
        if (selectedPaymentIds.length === 0 || !bulkPaymentMethod) {
            alert('Debe seleccionar un método de pago');
            return;
        }
        
        try {
            // Obtener IDs de cliente únicos de los pagos seleccionados
            const clientIds = Array.from(new Set(
                payments
                    .filter(p => selectedPaymentIds.includes(p.id))
                    .map(p => p.client?.id)
                    .filter((id): id is number => id !== undefined)
            ));

            const resp = await MonthlyBillingService.bulkMarkPaid({
                clientIds,
                month: selectedMonth,
                year: selectedYear,
                paymentMethod: bulkPaymentMethod,
                paymentDate: bulkPaymentDate
            });

            const updated = resp?.summary?.updated ?? 0;
            const already = resp?.summary?.alreadyPaid?.length ?? 0;
            const notFound = resp?.summary?.notFound?.length ?? 0;
            
            setSnackbar({ 
                open: true, 
                message: `Pagos actualizados: ${updated}. Ya pagados: ${already}. Sin pago: ${notFound}.`, 
                severity: 'success' 
            });
            
            setBulkDialogOpen(false);
            setSelectedPaymentIds([]);
            loadBillingData();
        } catch (e: any) {
            setSnackbar({ 
                open: true, 
                message: e?.response?.data?.message || 'Error marcando pagos', 
                severity: 'error' 
            });
        }
    };

    const getStatusChipProps = (payment: Payment) => {
        let status = payment.status;
        
        // Visual override for pending payments that are past due date
        if (status === 'pendiente') {
            const dueDate = new Date(payment.dueDate);
            const now = new Date();
            // Reset hours to compare dates only
            dueDate.setHours(23, 59, 59, 999); 
            
            if (now > dueDate) {
                status = 'vencido';
            }
        }

        switch (status) {
            case 'pagado':
                return { label: 'Pagado', color: 'success' as const };
            case 'pendiente':
                return { label: 'Pendiente', color: 'warning' as const };
            case 'vencido':
                return { label: 'Vencido', color: 'error' as const };
            case 'anulado':
                return { label: 'Anulado', color: 'default' as const };
            default:
                return { label: status, color: 'default' as const };
        }
    };

    const formatCurrency = (amount: number | string) => {
        return new Intl.NumberFormat('es-CO', {
            style: 'currency',
            currency: 'COP',
            minimumFractionDigits: 0
        }).format(Number(amount) || 0);
    };

    const reminderStats = payments.reduce(
        (acc, payment) => {
            acc.total += 1;
            if (payment.reminderSent) {
                acc.sent += 1;
            } else {
                acc.notSent += 1;
            }
            return acc;
        },
        { total: 0, sent: 0, notSent: 0 }
    );

    const reminderFilterLabel = filterReminder === 'sent'
        ? 'Enviados por WhatsApp'
        : filterReminder === 'not_sent'
            ? 'No enviados'
            : 'Todos';

    const paginatedPayments = filteredPayments.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

    const renderMobileCards = () => (
        <Box>
            {paginatedPayments.map((payment) => (
                <Card key={payment.id} sx={{ mb: 2, boxShadow: 3 }}>
                    <CardContent onClick={() => handleOpenDetailDialog(payment)}>
                        <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={1}>
                            <Box>
                                <Typography variant="subtitle1" fontWeight="bold">
                                    {payment.client?.fullName || 'Cliente Eliminado'}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    {payment.paymentMonth} {payment.paymentYear}
                                </Typography>
                            </Box>
                            <Chip 
                                label={payment.status === 'pagado' ? 'Pagado' : (payment.status === 'vencido' ? 'Vencido' : (payment.status === 'anulado' ? 'Anulado' : 'Pendiente'))} 
                                color={payment.status === 'pagado' ? 'success' : (payment.status === 'vencido' ? 'error' : (payment.status === 'anulado' ? 'default' : 'warning'))} 
                                size="small" 
                            />
                        </Box>
                        
                        <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
                             <Typography variant="body2">
                                Plan: {formatCurrency(Number(payment.servicePlanAmount))}
                             </Typography>
                             <Typography variant="h6" color="primary">
                                {formatCurrency(Number(payment.amount))}
                             </Typography>
                        </Box>

                        <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
                            <Chip
                                size="small"
                                color={payment.reminderSent ? 'success' : 'default'}
                                icon={payment.reminderSent ? <ReminderOnIcon /> : <ReminderOffIcon />}
                                label={payment.reminderSent ? 'Recordatorio enviado' : 'Sin envío'}
                            />
                            {payment.client && (
                            <Tooltip title={payment.reminderSent ? 'Deshabilitar envío (Ya enviado)' : 'Habilitar envío (No enviado)'}>
                                <IconButton
                                    size="small"
                                    color={payment.reminderSent ? 'success' : 'default'}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleUpdateReminderStatus([payment.client!.id], !payment.reminderSent);
                                    }}
                                >
                                    {payment.reminderSent ? <ReminderOnIcon /> : <ReminderOffIcon />}
                                </IconButton>
                            </Tooltip>
                            )}
                        </Box>

                        {payment.client?.secondaryPhone && (
                             <Typography variant="caption" display="block" color="text.secondary">
                                WhatsApp: {payment.client.secondaryPhone}
                             </Typography>
                        )}
                    </CardContent>
                    
                    <Box display="flex" justifyContent="flex-end" p={1} gap={1} borderTop={1} borderColor="divider">
                         <IconButton 
                            size="small" 
                            onClick={(e) => { e.stopPropagation(); handleOpenDetailDialog(payment); }}
                         >
                            <VisibilityIcon />
                        </IconButton>
                        {payment.client && (
                            <Tooltip title="Cuenta de cobro (PDF)">
                                <IconButton
                                    size="small"
                                    color="info"
                                    disabled={downloadingStatementId === payment.id}
                                    onClick={(e) => { e.stopPropagation(); handleDownloadStatement(payment); }}
                                >
                                    <PictureAsPdfIcon />
                                </IconButton>
                            </Tooltip>
                        )}
                        {(payment.status === 'pendiente' || payment.status === 'vencido') && (
                            <Button 
                                variant="contained" 
                                size="small" 
                                startIcon={<PaymentIcon />}
                                onClick={(e) => { e.stopPropagation(); handleOpenPaymentDialog(payment); }}
                            >
                                Pagar
                            </Button>
                        )}
                        {payment.status === 'pagado' && (
                            <Tooltip title="Anular pago">
                                <IconButton
                                    size="small"
                                    color="error"
                                    onClick={(e) => { e.stopPropagation(); handleAnularPayment(payment); }}
                                >
                                    <BlockIcon />
                                </IconButton>
                            </Tooltip>
                        )}
                        {payment.status === 'anulado' && (
                            <Tooltip title="Reactivar factura">
                                <IconButton
                                    size="small"
                                    color="primary"
                                    onClick={(e) => { e.stopPropagation(); handleAnularPayment(payment, 'reactivar'); }}
                                >
                                    <RestoreIcon />
                                </IconButton>
                            </Tooltip>
                        )}
                    </Box>
                </Card>
            ))}
        </Box>
    );

    return (
        <Box sx={{ p: isMobile ? 1 : 0 }}>
            <Box sx={{ mb: 3, display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', gap: isMobile ? 2 : 0, px: isMobile ? 0 : 3, pt: isMobile ? 0 : 3 }}>
                <Typography variant="h4">
                    Facturación Mensual
                </Typography>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', width: isMobile ? '100%' : 'auto' }}>
                    <FormControl size="small" sx={{ minWidth: 140 }}>
                        <Select
                            value={viewMode}
                            onChange={(e) => setViewMode(e.target.value as 'month' | 'cumulative')}
                            sx={{ fontSize: '0.75rem', fontWeight: 600, bgcolor: '#fff' }}
                        >
                            <MenuItem value="month" sx={{ fontSize: '0.75rem' }}>Facturación del Mes</MenuItem>
                            <MenuItem value="cumulative" sx={{ fontSize: '0.75rem' }}>Cartera Acumulada</MenuItem>
                        </Select>
                    </FormControl>
                    <FormControl size="small" sx={{ minWidth: 120 }}>
                        <Select
                            value={selectedMonth}
                            onChange={(e) => setSelectedMonth(e.target.value)}
                            sx={{ fontSize: '0.75rem', fontWeight: 600, bgcolor: '#fff' }}
                        >
                            {MONTHS.map(month => (
                                <MenuItem key={month} value={month} sx={{ fontSize: '0.75rem' }}>
                                    {month.charAt(0).toUpperCase() + month.slice(1)}
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <FormControl size="small" sx={{ minWidth: 80 }}>
                        <Select
                            value={selectedYear}
                            onChange={(e) => setSelectedYear(Number(e.target.value))}
                            sx={{ fontSize: '0.75rem', fontWeight: 600, bgcolor: '#fff' }}
                        >
                            {[2024, 2025, 2026, 2027].map(year => (
                                <MenuItem key={year} value={year} sx={{ fontSize: '0.75rem' }}>{year}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <Button
                        variant="contained"
                        size="small"
                        startIcon={<RefreshIcon />}
                        onClick={handleGenerateBilling}
                        disabled={loading}
                        sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem' }}
                    >
                        Generar Cobros
                    </Button>
                </Box>
            </Box>

            {/* Estadísticas */}
            {stats && (
                <Grid container spacing={3} sx={{ mb: 4, px: isMobile ? 0 : 3 }}>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card sx={{ borderLeft: '4px solid #4e73df', boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#4e73df', textTransform: 'uppercase', mb: 1 }}>
                                    Total Clientes
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {stats.total}
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card sx={{ borderLeft: '4px solid #36b9cc', boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#36b9cc', textTransform: 'uppercase', mb: 1 }}>
                                    Total a Cobrar
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.totalAmount)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.total} clientes
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card sx={{ borderLeft: '4px solid #1cc88a', boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#1cc88a', textTransform: 'uppercase', mb: 1 }}>
                                    Recaudado Total
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.paidAmount)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.paid} clientes
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card sx={{ borderLeft: '4px solid #20c997', boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#20c997', textTransform: 'uppercase', mb: 1 }}>
                                    Recaudado Solo Servicios
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.paidServicePlanAmount || 0)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    Sin productos ni adicionales
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card sx={{ borderLeft: '4px solid #e74a3b', boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#e74a3b', textTransform: 'uppercase', mb: 1 }}>
                                    Pendiente
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.pendingAmount)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.pending + stats.overdue} clientes
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                </Grid>
            )}

            <Grid container spacing={3} sx={{ mb: 3, px: isMobile ? 0 : 3 }}>
                <Grid item xs={12}>
                    <Card sx={{ borderLeft: '4px solid #20c997', boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                        <CardContent sx={{ py: '16px !important' }}>
                            <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#20c997', textTransform: 'uppercase', mb: 1 }}>
                                Recordatorios WhatsApp - {selectedMonth.charAt(0).toUpperCase() + selectedMonth.slice(1)} {selectedYear}
                            </Typography>
                            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                                <Chip
                                    label={`Total: ${reminderStats.total}`}
                                    size="small"
                                    variant={filterReminder === 'all' ? 'filled' : 'outlined'}
                                    color={filterReminder === 'all' ? 'primary' : 'default'}
                                    onClick={() => handleReminderFilterChange('all')}
                                    clickable
                                />
                                <Chip
                                    icon={<ReminderOnIcon />}
                                    label={`Enviados: ${reminderStats.sent}`}
                                    size="small"
                                    color={filterReminder === 'sent' ? 'success' : 'default'}
                                    variant={filterReminder === 'sent' ? 'filled' : 'outlined'}
                                    onClick={() => handleReminderFilterChange('sent')}
                                    clickable
                                />
                                <Chip
                                    icon={<ReminderOffIcon />}
                                    label={`No enviados: ${reminderStats.notSent}`}
                                    size="small"
                                    color={filterReminder === 'not_sent' ? 'warning' : 'default'}
                                    variant={filterReminder === 'not_sent' ? 'filled' : 'outlined'}
                                    onClick={() => handleReminderFilterChange('not_sent')}
                                    clickable
                                />
                            </Box>
                            <Typography sx={{ mt: 1, fontSize: '0.75rem', color: '#858796' }}>
                                Filtro activo: <strong>{reminderFilterLabel}</strong>
                            </Typography>
                        </CardContent>
                    </Card>
                </Grid>
            </Grid>

            {/* Nuevas tarjetas de desglose - Interactivas */}
            {stats && (
                <Grid container spacing={3} sx={{ mb: 4, px: isMobile ? 0 : 3 }}>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card 
                            onClick={() => setBillingComponentFilter(billingComponentFilter === 'servicePlan' ? 'all' : 'servicePlan')}
                            sx={{ 
                                borderLeft: '4px solid #f6c23e', 
                                boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease-in-out',
                                transform: billingComponentFilter === 'servicePlan' ? 'scale(1.02)' : 'scale(1)',
                                bgcolor: billingComponentFilter === 'servicePlan' ? 'rgba(246, 194, 62, 0.08)' : 'white',
                                border: billingComponentFilter === 'servicePlan' ? '2px solid #f6c23e' : 'none',
                                '&:hover': {
                                    boxShadow: '0 .3rem 2.5rem 0 rgba(58,59,69,.25)',
                                    transform: 'scale(1.03)'
                                }
                            }}
                        >
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#f6c23e', textTransform: 'uppercase', mb: 1 }}>
                                    Planes de Servicio
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.totalServicePlan)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.total} clientes
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card 
                            onClick={() => setBillingComponentFilter(billingComponentFilter === 'additionalServices' ? 'all' : 'additionalServices')}
                            sx={{ 
                                borderLeft: '4px solid #6f42c1', 
                                boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease-in-out',
                                transform: billingComponentFilter === 'additionalServices' ? 'scale(1.02)' : 'scale(1)',
                                bgcolor: billingComponentFilter === 'additionalServices' ? 'rgba(111, 66, 193, 0.08)' : 'white',
                                border: billingComponentFilter === 'additionalServices' ? '2px solid #6f42c1' : 'none',
                                '&:hover': {
                                    boxShadow: '0 .3rem 2.5rem 0 rgba(58,59,69,.25)',
                                    transform: 'scale(1.03)'
                                }
                            }}
                        >
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#6f42c1', textTransform: 'uppercase', mb: 1 }}>
                                    Servicios Adicionales
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.totalAdditionalServices)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.countAdditionalServices ?? 0} clientes
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card 
                            onClick={() => setBillingComponentFilter(billingComponentFilter === 'products' ? 'all' : 'products')}
                            sx={{ 
                                borderLeft: '4px solid #4e73df', 
                                boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease-in-out',
                                transform: billingComponentFilter === 'products' ? 'scale(1.02)' : 'scale(1)',
                                bgcolor: billingComponentFilter === 'products' ? 'rgba(78, 115, 223, 0.08)' : 'white',
                                border: billingComponentFilter === 'products' ? '2px solid #4e73df' : 'none',
                                '&:hover': {
                                    boxShadow: '0 .3rem 2.5rem 0 rgba(58,59,69,.25)',
                                    transform: 'scale(1.03)'
                                }
                            }}
                        >
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#4e73df', textTransform: 'uppercase', mb: 1 }}>
                                    Productos/Cuotas
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.totalProducts)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.countProducts ?? 0} clientes
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                        <Card 
                            onClick={() => setBillingComponentFilter(billingComponentFilter === 'installations' ? 'all' : 'installations')}
                            sx={{ 
                                borderLeft: '4px solid #36b9cc', 
                                boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease-in-out',
                                transform: billingComponentFilter === 'installations' ? 'scale(1.02)' : 'scale(1)',
                                bgcolor: billingComponentFilter === 'installations' ? 'rgba(54, 185, 204, 0.08)' : 'white',
                                border: billingComponentFilter === 'installations' ? '2px solid #36b9cc' : 'none',
                                '&:hover': {
                                    boxShadow: '0 .3rem 2.5rem 0 rgba(58,59,69,.25)',
                                    transform: 'scale(1.03)'
                                }
                            }}
                        >
                            <CardContent sx={{ py: '16px !important' }}>
                                <Typography sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#36b9cc', textTransform: 'uppercase', mb: 1 }}>
                                    Instalaciones
                                </Typography>
                                <Typography sx={{ fontSize: '1.25rem', fontWeight: 700, color: '#5a5c69' }}>
                                    {formatCurrency(stats.totalInstallationFees || 0)}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#858796', mt: 0.5 }}>
                                    {stats.countInstallations ?? 0} nuevas
                                </Typography>
                            </CardContent>
                        </Card>
                    </Grid>
                </Grid>
            )}

            {/* Recaudo por Método de Pago */}
            {payments.length > 0 && (() => {
                const methodColors: Record<string, string> = {
                    efectivo: '#1cc88a',
                    nequi: '#6f42c1',
                    bancolombia: '#00A650',
                    daviplata: '#e74a3b',
                    transferencia: '#4e73df',
                    otro: '#36b9cc',
                    sin_metodo: '#858796',
                };
                const methodLabels: Record<string, string> = {
                    efectivo: 'Efectivo',
                    nequi: 'Nequi',
                    bancolombia: 'Bancolombia',
                    daviplata: 'Daviplata',
                    transferencia: 'Transferencia',
                    otro: 'Otro',
                    sin_metodo: 'Sin Método',
                };
                const breakdown = payments
                    .filter(p => p.status === 'pagado')
                    .reduce<Record<string, { count: number; total: number }>>((acc, p) => {
                        const method = p.paymentMethod || 'sin_metodo';
                        if (!acc[method]) acc[method] = { count: 0, total: 0 };
                        acc[method].count++;
                        acc[method].total += Number(p.amount) || 0;
                        return acc;
                    }, {});
                const entries = Object.entries(breakdown).sort((a, b) => b[1].total - a[1].total);
                if (entries.length === 0) return null;
                return (
                    <>
                        <Typography sx={{ fontSize: '0.7rem', fontWeight: 800, color: 'rgba(0,0,0,0.4)', textTransform: 'uppercase', px: isMobile ? 0 : 3, mb: 1 }}>
                            Recaudo por Método de Pago
                        </Typography>
                        <Grid container spacing={2} sx={{ mb: 4, px: isMobile ? 0 : 3 }}>
                            {entries.map(([method, data]) => {
                                const color = methodColors[method] || '#858796';
                                const label = methodLabels[method] || method;
                                return (
                                    <Grid item xs={6} sm={4} md={2} key={method}>
                                        <Card sx={{ borderLeft: `4px solid ${color}`, boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
                                            <CardContent sx={{ py: '12px !important', px: '14px !important' }}>
                                                <Typography sx={{ fontSize: '0.65rem', fontWeight: 700, color, textTransform: 'uppercase', mb: 0.5 }}>
                                                    {label}
                                                </Typography>
                                                <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: '#5a5c69' }}>
                                                    {formatCurrency(data.total)}
                                                </Typography>
                                                <Typography sx={{ fontSize: '0.7rem', color: '#858796' }}>
                                                    {data.count} {data.count === 1 ? 'pago' : 'pagos'}
                                                </Typography>
                                            </CardContent>
                                        </Card>
                                    </Grid>
                                );
                            })}
                        </Grid>
                    </>
                );
            })()}

            {/* Filtro */}
            <Paper sx={{ mb: 3, mx: isMobile ? 0 : 3, p: 2, borderRadius: 2, boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)', borderBottom: '1px solid #e3e6f0' }}>
                <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                    <TextField
                        placeholder="Buscar cliente (Nombre o Cédula)..."
                        variant="outlined"
                        size="small"
                        value={searchTerm}
                        onChange={(e) => {
                            setSearchTerm(e.target.value);
                            setPage(0);
                        }}
                        InputProps={{
                            startAdornment: <SearchIcon sx={{ color: '#d1d3e2', mr: 1, fontSize: 18 }} />,
                            sx: { fontSize: '0.75rem' }
                        }}
                        sx={{ minWidth: 300 }}
                    />
                    <FormControl size="small" sx={{ minWidth: 150 }}>
                        <Select
                            value={filterStatus}
                            onChange={(e) => setFilterStatus(e.target.value)}
                            sx={{ fontSize: '0.75rem' }}
                        >
                            <MenuItem value="all" sx={{ fontSize: '0.75rem' }}>Todos los estados</MenuItem>
                            <MenuItem value="pendiente" sx={{ fontSize: '0.75rem' }}>Pendiente</MenuItem>
                            <MenuItem value="pagado" sx={{ fontSize: '0.75rem' }}>Pagado</MenuItem>
                            <MenuItem value="vencido" sx={{ fontSize: '0.75rem' }}>Vencido</MenuItem>
                        </Select>
                    </FormControl>
                    <FormControl size="small" sx={{ minWidth: 180 }}>
                        <Select
                            value={filterReminder}
                            onChange={(e) => setFilterReminder(e.target.value as 'all' | 'sent' | 'not_sent')}
                            sx={{ fontSize: '0.75rem' }}
                        >
                            <MenuItem value="all" sx={{ fontSize: '0.75rem' }}>Todos los recordatorios</MenuItem>
                            <MenuItem value="sent" sx={{ fontSize: '0.75rem' }}>Enviado por WhatsApp</MenuItem>
                            <MenuItem value="not_sent" sx={{ fontSize: '0.75rem' }}>No enviado</MenuItem>
                        </Select>
                    </FormControl>
                    {billingComponentFilter !== 'all' && (
                        <Chip
                            label={`Filtro: ${
                                billingComponentFilter === 'servicePlan' ? 'Planes' :
                                billingComponentFilter === 'additionalServices' ? 'Servicios Adic.' :
                                billingComponentFilter === 'products' ? 'Productos' :
                                'Instalaciones'
                            }`}
                            onDelete={() => setBillingComponentFilter('all')}
                            color="primary"
                            variant="filled"
                            size="small"
                        />
                    )}
                    <Button
                        variant="outlined"
                        size="small"
                        startIcon={<ClearIcon />}
                        onClick={handleClearFilters}
                        disabled={!searchTerm && filterStatus === 'all' && filterReminder === 'all' && billingComponentFilter === 'all'}
                        sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem' }}
                    >
                        Limpiar Filtros
                    </Button>
                </Box>
            </Paper>

            {/* Tabla de pagos (Desktop) o Tarjetas (Mobile) */}
            {isMobile ? renderMobileCards() : (
            <Paper sx={{ mb: 4, mx: 3, borderRadius: 2, boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)', overflow: 'hidden' }}>
                <TableContainer>
                    <Table size="small">
                        <TableHead>
                            <TableRow>
                                <TableCell sx={{ width: 48 }}>
                                    <Tooltip title={allSelected ? 'Deseleccionar todos' : 'Seleccionar todos (solo pendientes)'}>
                                        <Checkbox
                                            indeterminate={someSelected}
                                            checked={allSelected}
                                            onChange={toggleSelectAll}
                                            size="small"
                                        />
                                    </Tooltip>
                                </TableCell>
                                <TableCell>Cliente</TableCell>
                                <TableCell>Servicios/Productos</TableCell>
                                <TableCell>Monto Total</TableCell>
                                <TableCell>Estado</TableCell>
                                <TableCell>Fecha Cobro</TableCell>
                                <TableCell align="center">Acciones</TableCell>
                            </TableRow>
                        </TableHead>
                    <TableBody>
                        {paginatedPayments.map((payment, index) => (
                            <TableRow 
                                key={payment.id}
                                sx={{ 
                                    '&:hover': { backgroundColor: 'rgba(45,91,255,0.04)' }
                                }}
                            >
                                <TableCell>
                                    <Checkbox
                                        checked={selectedPaymentIds.includes(payment.id)}
                                        onChange={() => toggleSelectOne(payment.id, payment.status === 'pagado' ? 'pagado' : 'pendiente')}
                                    />
                                </TableCell>
                                <TableCell>
                                    <Box
                                        sx={{ cursor: 'pointer' }}
                                        title="Ver detalles del cliente"
                                        onClick={() => payment.client && navigate(`/clients/${payment.client.id}`, { state: { from: 'billing' } })}
                                    >
                                        <Typography variant="body2" sx={{ fontWeight: 500, textDecoration: 'underline' }}>
                                            {payment.client?.fullName || 'Cliente Desconocido'}
                                        </Typography>
                                        <Typography variant="caption" color="textSecondary">
                                            {payment.client?.identificationNumber || '-'}
                                        </Typography>
                                    </Box>
                                </TableCell>
                                <TableCell>
                                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                                        {payment.client?.installations && payment.client.installations.length > 0 ? (
                                            payment.client.installations
                                                .filter(inst => inst.isActive)
                                                .map((inst, i) => (
                                                    <Chip
                                                        key={`plan-${i}`}
                                                        label={inst.servicePlan?.name || inst.serviceType}
                                                        size="small"
                                                        color="primary"
                                                        variant="filled"
                                                        sx={{ fontWeight: 'bold' }}
                                                    />
                                                ))
                                        ) : (
                                            <Chip
                                                label={payment.installation?.servicePlan?.name || payment.installation?.serviceType || '-'}
                                                size="small"
                                                color="default"
                                                variant="outlined"
                                            />
                                        )}
                                        
                                        {payment.client?.additionalServices?.filter(s => s.status === 'activo').map((service, i) => {
                                            let label = service.name || '';
                                            let color: 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning' = 'default';
                                            let variant: 'filled' | 'outlined' = 'outlined';

                                            if (label) {
                                                if (/netflix/i.test(label)) {
                                                    label = 'N';
                                                    color = 'error';
                                                    variant = 'filled';
                                                } else if (/tele.?lat/i.test(label.replace(/\s+/g,'')) || /tele\s+latino/i.test(label)) {
                                                    label = 'TeleL';
                                                    color = 'secondary';
                                                    variant = 'filled';
                                                } else if (/tv\s*box/i.test(label) || /tvbox/i.test(label.replace(/\s+/g,''))) {
                                                    label = 'TVBox';
                                                    color = 'info';
                                                    variant = 'filled';
                                                }
                                            }

                                            return (
                                                <Chip
                                                    key={`svc-${i}`}
                                                    label={label}
                                                    size="small"
                                                    color={color}
                                                    variant={variant}
                                                    title={service.name}
                                                    sx={variant === 'filled' ? { fontWeight: 'bold' } : {}}
                                                />
                                            );
                                        })}

                                        {payment.client?.productsSold?.filter(p => p.status !== 'completado').map((product, i) => {
                                            let label = product.productName;
                                            let color: 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning' = 'default';
                                            
                                            if (/tv\s*box|tvbox/i.test(product.productName)) {
                                                label = 'TVBox';
                                                color = 'info';
                                            } else if (/router/i.test(product.productName)) {
                                                label = 'Router';
                                                color = 'primary';
                                            } else if (/antena/i.test(product.productName)) {
                                                label = 'Antena';
                                                color = 'secondary';
                                            }

                                            return (
                                                <Chip
                                                    key={`prod-${i}`}
                                                    label={label}
                                                    size="small"
                                                    color={color}
                                                    variant="filled"
                                                    title={`Producto: ${product.productName}`}
                                                />
                                            );
                                        })}

                                        {payment.isProrated && (
                                            <Chip 
                                                label="Prorrateo" 
                                                size="small" 
                                                color="info" 
                                                variant="outlined"
                                            />
                                        )}
                                    </Box>
                                </TableCell>
                                <TableCell>
                                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                        {formatCurrency(payment.amount)}
                                    </Typography>
                                    {(payment.additionalServicesAmount > 0 || payment.productInstallmentsAmount > 0) && (
                                        <Typography variant="caption" color="textSecondary">
                                            + servicios/productos
                                        </Typography>
                                    )}
                                    {Number(payment.previousDebtAmount || 0) > 0 && (
                                        <Typography variant="caption" sx={{ display: 'block', color: 'warning.main', fontWeight: 600 }}>
                                            + saldo anterior {formatCurrency(payment.previousDebtAmount || 0)}
                                        </Typography>
                                    )}
                                </TableCell>
                                <TableCell>
                                    <Chip 
                                        {...getStatusChipProps(payment)}
                                        size="small"
                                    />
                                </TableCell>
                                <TableCell>
                                    {(() => {
                                        const installations = payment.client?.installations || [];
                                        const active = installations.find(i => i.isActive) || installations[0];
                                        return active ? formatLocalDate(active.installationDate) : '-';
                                    })()}
                                </TableCell>
                                <TableCell align="center">
                                    <Tooltip title="Ver detalle">
                                        <IconButton 
                                            size="small" 
                                            onClick={() => handleOpenDetailDialog(payment)}
                                        >
                                            <VisibilityIcon />
                                        </IconButton>
                                    </Tooltip>
                                    {payment.client && (
                                        <Tooltip title="Cuenta de cobro (PDF)">
                                            <IconButton
                                                size="small"
                                                color="info"
                                                disabled={downloadingStatementId === payment.id}
                                                onClick={() => handleDownloadStatement(payment)}
                                            >
                                                <PictureAsPdfIcon />
                                            </IconButton>
                                        </Tooltip>
                                    )}
                                    {(payment.status === 'pendiente' || payment.status === 'vencido') && (
                                        <Tooltip title="Registrar pago">
                                            <IconButton 
                                                size="small" 
                                                color="primary"
                                                onClick={() => handleOpenPaymentDialog(payment)}
                                            >
                                                <PaymentIcon />
                                            </IconButton>
                                        </Tooltip>
                                    )}
                                    {payment.status === 'pagado' && (
                                        <Tooltip title="Anular pago">
                                            <IconButton
                                                size="small"
                                                color="error"
                                                onClick={() => handleAnularPayment(payment)}
                                            >
                                                <BlockIcon />
                                            </IconButton>
                                        </Tooltip>
                                    )}
                                    {payment.status === 'anulado' && (
                                        <Tooltip title="Reactivar factura">
                                            <IconButton
                                                size="small"
                                                color="primary"
                                                onClick={() => handleAnularPayment(payment, 'reactivar')}
                                            >
                                                <RestoreIcon />
                                            </IconButton>
                                        </Tooltip>
                                    )}
                                    {payment.client && (
                                    <Tooltip title={payment.reminderSent ? "Deshabilitar envío (Ya enviado)" : "Habilitar envío (No enviado)"}>
                                        <IconButton
                                            size="small"
                                            color={payment.reminderSent ? "success" : "default"}
                                            onClick={() => handleUpdateReminderStatus([payment.client!.id], !payment.reminderSent)}
                                        >
                                            {payment.reminderSent ? <ReminderOnIcon /> : <ReminderOffIcon />}
                                        </IconButton>
                                    </Tooltip>
                                    )}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </TableContainer>
            </Paper>
            )}

            <TablePagination
                component="div"
                count={filteredPayments.length}
                page={page}
                onPageChange={(_, newPage) => setPage(newPage)}
                rowsPerPage={rowsPerPage}
                onRowsPerPageChange={(e) => {
                    setRowsPerPage(parseInt(e.target.value, 10));
                    setPage(0);
                }}
                rowsPerPageOptions={[5, 10, 25, 50]}
                labelRowsPerPage="Filas por página:"
            />

            {/* Barra de acciones para selección múltiple */}
            {selectedPaymentIds.length > 0 && (
                <Paper sx={{ p: 2, mt: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
                    <Typography variant="body2">
                        Seleccionados: {selectedPaymentIds.length} pago(s)
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 1 }}>
                        <Button 
                            variant="contained" 
                            color="info" 
                            startIcon={<ReminderOffIcon />}
                            onClick={() => {
                                const clientIds = payments.filter(p => selectedPaymentIds.includes(p.id) && p.client).map(p => p.client!.id);
                                if (clientIds.length === 0) return;
                                handleUpdateReminderStatus(clientIds, false);
                            }}
                        >
                            Resetear Envíos
                        </Button>
                        <Button 
                            variant="contained" 
                            color="secondary" 
                            startIcon={<ReminderOnIcon />}
                            onClick={() => {
                                const clientIds = payments.filter(p => selectedPaymentIds.includes(p.id) && p.client).map(p => p.client!.id);
                                if (clientIds.length === 0) return;
                                handleUpdateReminderStatus(clientIds, true);
                            }}
                        >
                            Marcar Enviados
                        </Button>
                        <Button 
                            variant="contained" 
                            color="primary" 
                            onClick={handleOpenBulkDialog}
                        >
                            Marcar como Pagado
                        </Button>
                    </Box>
                </Paper>
            )}

            <Snackbar
                open={snackbar.open}
                autoHideDuration={6000}
                onClose={() => setSnackbar({ ...snackbar, open: false })}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            >
                <Alert onClose={() => setSnackbar({ ...snackbar, open: false })} severity={snackbar.severity} variant="filled">
                    {snackbar.message}
                </Alert>
            </Snackbar>

            {/* Dialog para confirmación de cambio masivo */}
            <Dialog open={bulkDialogOpen} onClose={() => setBulkDialogOpen(false)} maxWidth="sm" fullWidth>
                <DialogTitle>Confirmar Marcado Masivo de Pagos</DialogTitle>
                <DialogContent>
                    <Box sx={{ pt: 2 }}>
                        <Alert severity="warning" sx={{ mb: 3 }}>
                            <Typography variant="body2" sx={{ fontWeight: 'bold', mb: 1 }}>
                                Esta acción marcará {selectedPaymentIds.length} pago(s) como pagado(s)
                            </Typography>
                            <Typography variant="body2">
                                Mes: <strong>{selectedMonth.charAt(0).toUpperCase() + selectedMonth.slice(1)} {selectedYear}</strong>
                            </Typography>
                            <Typography variant="body2">
                                Clientes afectados: <strong>
                                    {Array.from(new Set(
                                        payments
                                            .filter(p => selectedPaymentIds.includes(p.id))
                                            .map(p => p.client.fullName)
                                    )).length}
                                </strong>
                            </Typography>
                        </Alert>

                        <TextField
                            fullWidth
                            label="Fecha de Pago"
                            type="date"
                            value={bulkPaymentDate}
                            onChange={(e) => setBulkPaymentDate(e.target.value)}
                            sx={{ mb: 2 }}
                            InputLabelProps={{ shrink: true }}
                        />

                        <FormControl fullWidth sx={{ mb: 2 }}>
                            <InputLabel>Método de Pago *</InputLabel>
                            <Select
                                value={bulkPaymentMethod}
                                label="Método de Pago *"
                                onChange={(e) => setBulkPaymentMethod(e.target.value)}
                            >
                                <MenuItem value="efectivo">Efectivo</MenuItem>
                                <MenuItem value="bancolombia">Bancolombia</MenuItem>
                            </Select>
                        </FormControl>

                        <Alert severity="info">
                            <Typography variant="caption">
                                Los pagos ya marcados como pagados no serán afectados.
                            </Typography>
                        </Alert>
                    </Box>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setBulkDialogOpen(false)}>Cancelar</Button>
                    <Button 
                        onClick={handleBulkMarkPaid} 
                        variant="contained" 
                        color="primary"
                        disabled={!bulkPaymentMethod}
                    >
                        Confirmar y Marcar Pagados
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Dialog para registrar pago */}
            <Dialog open={paymentDialogOpen} onClose={() => setPaymentDialogOpen(false)} maxWidth="sm" fullWidth>
                <DialogTitle>Registrar Pago</DialogTitle>
                <DialogContent>
                    {selectedPayment && (() => {
                        const monthIndex = MONTHS.indexOf(selectedPayment.paymentMonth.toLowerCase());
                        const paymentAbsoluteMonth = selectedPayment.paymentYear * 12 + monthIndex;

                        // Mes objetivo de una cuota = mes de venta + (número de cuota - 1)
                        const targetMonthOf = (product: { saleDate?: string }, inst: { installmentNumber: number }) => {
                            if (product.saleDate) {
                                const sale = new Date(product.saleDate);
                                if (!isNaN(sale.getTime())) {
                                    return sale.getFullYear() * 12 + sale.getMonth() + (Number(inst.installmentNumber) - 1);
                                }
                            }
                            // Fallback: ventana del período de facturación (día 10 del mes siguiente)
                            return null;
                        };

                        // Cuotas incluidas en el cobro base: las de ESTE mes objetivo (o vencidas de meses anteriores, que
                        // entran en la deuda). El backend las marca como pagadas al registrar este pago.
                        const includedInstallments = selectedPayment.client?.productsSold?.flatMap(product =>
                            (product.installmentPayments || [])
                                .filter(inst => {
                                    if (inst.status !== 'pendiente') return false;
                                    const targetAbs = targetMonthOf(product, inst);
                                    // Sin saleDate cae a la ventana: vence dentro de [inicio del mes, 10 del siguiente]
                                    if (targetAbs === null) {
                                        const dueDate = new Date(inst.dueDate);
                                        const windowEnd = new Date(selectedPayment.paymentYear, monthIndex + 1, 10);
                                        const windowStart = new Date(selectedPayment.paymentYear, monthIndex, 1);
                                        return dueDate >= windowStart && dueDate <= windowEnd;
                                    }
                                    return targetAbs <= paymentAbsoluteMonth;
                                })
                                .map(inst => ({ ...inst, productName: product.productName }))
                        ) || [];

                        // Cuotas ya pagadas (para referencia)
                        const paidInstallments = selectedPayment.client?.productsSold?.flatMap(product =>
                            (product.installmentPayments || [])
                                .filter(inst => inst.status === 'completado')
                                .map(inst => ({ ...inst, productName: product.productName }))
                        ) || [];

                        // Cuotas futuras opcionales (mes objetivo posterior al del cobro, se pueden pagar anticipadamente)
                        const futureInstallments = selectedPayment.client?.productsSold?.flatMap(product =>
                            (product.installmentPayments || [])
                                .filter(inst => {
                                    if (inst.status !== 'pendiente') return false;
                                    const targetAbs = targetMonthOf(product, inst);
                                    if (targetAbs === null) {
                                        const dueDate = new Date(inst.dueDate);
                                        const windowEnd = new Date(selectedPayment.paymentYear, monthIndex + 1, 10);
                                        return dueDate > windowEnd;
                                    }
                                    return targetAbs > paymentAbsoluteMonth;
                                })
                                .map(inst => ({ ...inst, productName: product.productName }))
                        ) || [];

                        const extraAmount = futureInstallments
                            .filter(i => extraInstallmentIds.includes(i.id))
                            .reduce((sum, i) => sum + Number(i.amount), 0);

                        const allInstallments = [...includedInstallments, ...futureInstallments, ...paidInstallments];
                        const hasProducts = allInstallments.length > 0;

                        return (
                        <Box sx={{ pt: 2 }}>
                            <Alert severity="info" sx={{ mb: 2 }}>
                                <Typography variant="body2">
                                    <strong>Cliente:</strong> {selectedPayment.client?.fullName || 'Desconocido'}
                                </Typography>
                                {Number(selectedPayment.servicePlanAmount) > 0 && (
                                    <Typography variant="body2">
                                        Plan de servicio: {formatCurrency(selectedPayment.servicePlanAmount)}
                                    </Typography>
                                )}
                                {Number(selectedPayment.additionalServicesAmount) > 0 && (
                                    <Typography variant="body2">
                                        Servicios adicionales: {formatCurrency(selectedPayment.additionalServicesAmount)}
                                    </Typography>
                                )}
                                {Number(selectedPayment.productInstallmentsAmount) > 0 && (
                                    <Typography variant="body2">
                                        Cuotas de productos: {formatCurrency(selectedPayment.productInstallmentsAmount)}
                                    </Typography>
                                )}
                                {Number(selectedPayment.previousDebtAmount || 0) > 0 && (
                                    <Typography variant="body2" sx={{ color: 'warning.dark', fontWeight: 700 }}>
                                        Saldo anterior (meses vencidos): {formatCurrency(selectedPayment.previousDebtAmount || 0)}
                                    </Typography>
                                )}
                                {extraAmount > 0 && (
                                    <Typography variant="body2" color="primary" sx={{ fontWeight: 'bold' }}>
                                        + Cuotas adicionales seleccionadas: {formatCurrency(extraAmount)}
                                    </Typography>
                                )}
                                <Typography variant="h6" sx={{ mt: 1 }}>
                                    <strong>Total a Pagar:</strong> {formatCurrency(
                                        (includeMonthInstallments
                                            ? Number(selectedPayment.amount)
                                            : Number(selectedPayment.amount) - Number(selectedPayment.productInstallmentsAmount || 0))
                                        + extraAmount
                                    )}
                                </Typography>
                            </Alert>

                            {/* Cuotas de productos/servicios */}
                            {hasProducts && (
                                <Box sx={{ mb: 2 }}>
                                    <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 700 }}>
                                        Cuotas de productos
                                    </Typography>

                                    {/* Cuotas incluidas en el cobro base */}
                                    {includedInstallments.length > 0 && (
                                        <Box sx={{ mb: 1, border: '1px solid #1976d2', borderRadius: 1, p: 1, bgcolor: '#e3f2fd' }}>
                                            <FormControlLabel
                                                control={
                                                    <Checkbox
                                                        size="small"
                                                        checked={includeMonthInstallments}
                                                        onChange={(e) => setIncludeMonthInstallments(e.target.checked)}
                                                    />
                                                }
                                                label={
                                                    <Typography variant="caption" sx={{ color: '#1565c0', fontWeight: 700 }}>
                                                        {includeMonthInstallments
                                                            ? '✓ Incluidas en este cobro (se marcarán como pagadas)'
                                                            : 'Cuotas del mes excluidas (quedarán pendientes)'}
                                                    </Typography>
                                                }
                                            />
                                            <List dense>
                                                {includedInstallments.map(inst => (
                                                    <ListItem key={inst.id} disablePadding sx={{ py: 0.25 }}>
                                                        <ListItemText
                                                            primary={
                                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                                                    {inst.productName} — Cuota {inst.installmentNumber}
                                                                </Typography>
                                                            }
                                                            secondary={
                                                                <Typography variant="caption" color="text.secondary">
                                                                    {formatCurrency(inst.amount)} · Vence: {formatLocalDate(inst.dueDate)}
                                                                </Typography>
                                                            }
                                                        />
                                                    </ListItem>
                                                ))}
                                            </List>
                                        </Box>
                                    )}

                                    {/* Cuotas ya pagadas (referencia) */}
                                    {paidInstallments.length > 0 && (
                                        <Box sx={{ mb: 1, border: '1px solid #c8e6c9', borderRadius: 1, p: 1, bgcolor: '#f1f8f1' }}>
                                            <Typography variant="caption" sx={{ color: '#2e7d32', fontWeight: 700, display: 'block', mb: 0.5 }}>
                                                ✓ Ya pagadas (referencia)
                                            </Typography>
                                            <List dense>
                                                {paidInstallments.map(inst => (
                                                    <ListItem key={inst.id} disablePadding sx={{ py: 0.25 }}>
                                                        <ListItemText
                                                            primary={
                                                                <Typography variant="body2" sx={{ color: '#388e3c' }}>
                                                                    {inst.productName} — Cuota {inst.installmentNumber}
                                                                </Typography>
                                                            }
                                                            secondary={
                                                                <Typography variant="caption" color="text.secondary">
                                                                    {formatCurrency(inst.amount)} · Pagada: {inst.paymentDate ? formatLocalDate(inst.paymentDate) : '—'}
                                                                </Typography>
                                                            }
                                                        />
                                                    </ListItem>
                                                ))}
                                            </List>
                                        </Box>
                                    )}

                                    {/* Cuotas futuras opcionales */}
                                    {futureInstallments.length > 0 && (
                                        <Box sx={{ border: '1px solid #ffe082', borderRadius: 1, p: 1, bgcolor: '#fffde7' }}>
                                            <Typography variant="caption" sx={{ color: '#f57f17', fontWeight: 700, display: 'block', mb: 0.5 }}>
                                                Cuotas futuras — puede pagar anticipadamente (opcional):
                                            </Typography>
                                            <List dense>
                                                {futureInstallments.map(inst => (
                                                    <ListItem key={inst.id} disablePadding sx={{ py: 0.25 }}>
                                                        <ListItemIcon sx={{ minWidth: 36 }}>
                                                            <Checkbox
                                                                edge="start"
                                                                size="small"
                                                                checked={extraInstallmentIds.includes(inst.id)}
                                                                tabIndex={-1}
                                                                disableRipple
                                                                onChange={() => {
                                                                    setExtraInstallmentIds(prev =>
                                                                        prev.includes(inst.id)
                                                                            ? prev.filter(id => id !== inst.id)
                                                                            : [...prev, inst.id]
                                                                    );
                                                                }}
                                                            />
                                                        </ListItemIcon>
                                                        <ListItemText
                                                            primary={
                                                                <Typography variant="body2">
                                                                    {inst.productName} — Cuota {inst.installmentNumber}
                                                                </Typography>
                                                            }
                                                            secondary={
                                                                <Typography variant="caption" color="text.secondary">
                                                                    {formatCurrency(inst.amount)} · Vence: {formatLocalDate(inst.dueDate)}
                                                                </Typography>
                                                            }
                                                        />
                                                    </ListItem>
                                                ))}
                                            </List>
                                        </Box>
                                    )}
                                </Box>
                            )}

                            <TextField
                                fullWidth
                                label="Fecha de Pago"
                                type="date"
                                value={paymentDate}
                                onChange={(e) => setPaymentDate(e.target.value)}
                                sx={{ mb: 2 }}
                                InputLabelProps={{ shrink: true }}
                            />

                            <FormControl fullWidth sx={{ mb: 2 }}>
                                <InputLabel>Método de Pago *</InputLabel>
                                <Select
                                    value={paymentMethod}
                                    label="Método de Pago *"
                                    onChange={(e) => setPaymentMethod(e.target.value)}
                                >
                                    <MenuItem value="efectivo">Efectivo</MenuItem>
                                    <MenuItem value="bancolombia">Bancolombia</MenuItem>
                                </Select>
                            </FormControl>

                            <TextField
                                fullWidth
                                label="Notas"
                                multiline
                                rows={3}
                                value={paymentNotes}
                                onChange={(e) => setPaymentNotes(e.target.value)}
                            />
                        </Box>
                        );
                    })()}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPaymentDialogOpen(false)}>Cancelar</Button>
                    <Button onClick={handleRegisterPayment} variant="contained" color="primary">
                        Registrar Pago
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Dialog para detalle */}
            <Dialog open={detailDialogOpen} onClose={() => setDetailDialogOpen(false)} maxWidth="md" fullWidth>
                <DialogTitle>Detalle del Pago</DialogTitle>
                <DialogContent>
                    {selectedPayment && (
                        <Box sx={{ pt: 2 }}>
                            <Grid container spacing={2}>
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Cliente</Typography>
                                    <Typography variant="body1">{selectedPayment.client?.fullName || 'Desconocido'}</Typography>
                                </Grid>
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Estado</Typography>
                                    <Chip {...getStatusChipProps(selectedPayment)} size="small" />
                                </Grid>
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Servicio(s)</Typography>
                                    <Typography variant="body1">
                                        {selectedPayment.client?.installations && selectedPayment.client.installations.length > 0 ? (
                                            selectedPayment.client.installations
                                                .filter(inst => inst.isActive)
                                                .map(inst => (
                                                    <div key={inst.id}>
                                                        {inst.servicePlan?.name || inst.serviceType}
                                                        {inst.servicePlan?.speedMbps && ` (${inst.servicePlan.speedMbps} Mbps)`}
                                                    </div>
                                                ))
                                        ) : (
                                            selectedPayment.installation?.servicePlan?.name || selectedPayment.installation?.serviceType || 'Sin servicio'
                                        )}
                                    </Typography>
                                </Grid>
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Fecha Vencimiento</Typography>
                                    <Typography variant="body1">
                                        {formatLocalDate(selectedPayment.dueDate)}
                                    </Typography>
                                </Grid>
                                
                                <Grid item xs={12}>
                                    <Typography variant="h6" sx={{ mt: 2, mb: 1 }}>Desglose del Cobro</Typography>
                                </Grid>
                                
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Plan de Servicio</Typography>
                                    <Typography variant="body1">{formatCurrency(selectedPayment.servicePlanAmount)}</Typography>
                                </Grid>
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Servicios Adicionales</Typography>
                                    <Typography variant="body1">{formatCurrency(selectedPayment.additionalServicesAmount)}</Typography>
                                </Grid>
                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary">Cuotas de Productos</Typography>
                                    <Typography variant="body1">{formatCurrency(selectedPayment.productInstallmentsAmount)}</Typography>
                                </Grid>
                                {Number(selectedPayment.previousDebtAmount || 0) > 0 && (
                                    <Grid item xs={6}>
                                        <Typography variant="subtitle2" sx={{ color: 'warning.dark' }}>Saldo Anterior (vencido)</Typography>
                                        <Typography variant="body1" sx={{ color: 'warning.dark', fontWeight: 600 }}>
                                            {formatCurrency(selectedPayment.previousDebtAmount || 0)}
                                        </Typography>
                                    </Grid>
                                )}
                                
                                {/* Desglose de cuotas de productos */}
                                {selectedPayment.client?.productsSold && selectedPayment.client.productsSold.length > 0 && (
                                    <Grid item xs={12}>
                                        <Accordion disableGutters elevation={0} sx={{ '&:before': { display: 'none' }, border: '1px solid #e0e0e0', borderRadius: 1 }}>
                                            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                                                <Typography variant="subtitle2">Ver detalle de cuotas</Typography>
                                            </AccordionSummary>
                                            <AccordionDetails>
                                                <List dense>
{selectedPayment.client.productsSold.flatMap(product => 
                                                        product.installmentPayments
                                                            ?.filter(inst => {
                                                                // Mostrar cuotas cuyo mes objetivo es este mes (o antes si están pendientes):
                                                                // mes de venta + (número de cuota - 1). Fallback a la ventana (hasta día 10 del siguiente).
                                                                if (!inst.dueDate) return false;
                                                                const targetAbs = (() => {
                                                                    if (product.saleDate) {
                                                                        const sale = new Date(product.saleDate);
                                                                        if (!isNaN(sale.getTime())) {
                                                                            return sale.getFullYear() * 12 + sale.getMonth() + (Number(inst.installmentNumber) - 1);
                                                                        }
                                                                    }
                                                                    return null;
                                                                })();
                                                                const monthIndex = MONTHS.indexOf(selectedPayment.paymentMonth.toLowerCase());
                                                                const paymentAbs = selectedPayment.paymentYear * 12 + monthIndex;
                                                                if (targetAbs !== null) {
                                                                    return targetAbs <= paymentAbs && (inst.status === 'pendiente' || inst.status === 'completado');
                                                                }
                                                                const dueDate = new Date(inst.dueDate);
                                                                const billingPeriodEnd = new Date(selectedPayment.paymentYear, monthIndex + 1, 10);
                                                                return dueDate <= billingPeriodEnd && (inst.status === 'pendiente' || inst.status === 'completado');
                                                            })
                                                            .map(inst => (
                                                                <ListItem key={`${product.id}-${inst.id}`}>
                                                                    <ListItemText 
                                                                        primary={`${product.productName} - Cuota ${inst.installmentNumber}`}
                                                                        secondary={`Vence: ${formatLocalDate(inst.dueDate)} - Estado: ${inst.status}`}
                                                                    />
                                                                    <Typography variant="body2">{formatCurrency(inst.amount)}</Typography>
                                                                </ListItem>
                                                            ))
                                                    )}
                                                </List>
                                            </AccordionDetails>
                                        </Accordion>
                                    </Grid>
                                )}

                                <Grid item xs={6}>
                                    <Typography variant="subtitle2" color="textSecondary" sx={{ fontWeight: 'bold' }}>Total</Typography>
                                    <Typography variant="h6" color="primary">{formatCurrency(selectedPayment.amount)}</Typography>
                                </Grid>

                                {selectedPayment.isProrated && (
                                    <Grid item xs={12}>
                                        <Alert severity="info">
                                            Prorrateo: {selectedPayment.billedDays} días de {selectedPayment.totalDaysInMonth}
                                        </Alert>
                                    </Grid>
                                )}

                                {selectedPayment.paymentDate && (
                                    <>
                                        <Grid item xs={6}>
                                            <Typography variant="subtitle2" color="textSecondary">Fecha de Pago</Typography>
                                            <Typography variant="body1">
                                                {formatLocalDate(selectedPayment.paymentDate)}
                                            </Typography>
                                        </Grid>
                                        <Grid item xs={6}>
                                            <Typography variant="subtitle2" color="textSecondary">Método de Pago</Typography>
                                            <Typography variant="body1">{selectedPayment.paymentMethod || '-'}</Typography>
                                        </Grid>
                                    </>
                                )}

                                {selectedPayment.notes && (
                                    <Grid item xs={12}>
                                        <Typography variant="subtitle2" color="textSecondary">Notas</Typography>
                                        <Typography variant="body2">{selectedPayment.notes}</Typography>
                                    </Grid>
                                )}

                                {statusHistory.length > 0 && (
                                    <Grid item xs={12}>
                                        <Typography variant="subtitle2" color="textSecondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}>
                                            <HistoryIcon fontSize="small" /> Historial de estados
                                        </Typography>
                                        <Paper variant="outlined" sx={{ p: 1 }}>
                                            {statusHistory.map(entry => (
                                                <Box key={entry.id} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, alignItems: 'center', py: 0.5 }}>
                                                    <Typography variant="caption" color="textSecondary" sx={{ minWidth: 100 }}>
                                                        {formatLocalDate(entry.created_at)}
                                                    </Typography>
                                                    <Chip size="small" variant="outlined" label={`${entry.previousStatus} → ${entry.newStatus}`} />
                                                    <Typography variant="body2" sx={{ flex: 1, minWidth: 180 }}>
                                                        {entry.reason || 'Sin motivo'}
                                                    </Typography>
                                                    {entry.userName && (
                                                        <Typography variant="caption" color="textSecondary">{entry.userName}</Typography>
                                                    )}
                                                </Box>
                                            ))}
                                        </Paper>
                                    </Grid>
                                )}
                            </Grid>
                        </Box>
                    )}
                </DialogContent>
                <DialogActions>
                    {selectedPayment?.status === 'pagado' && (
                        <>
                            <Button color="warning" startIcon={<BlockIcon />} onClick={() => handleAnularPayment(selectedPayment)}>Anular pago</Button>
                            <Button color="error" startIcon={<DeleteIcon />} onClick={() => handleDeletePayment(selectedPayment)}>Eliminar</Button>
                        </>
                    )}
                    {selectedPayment?.status === 'anulado' && (
                        <Button color="primary" startIcon={<RestoreIcon />} onClick={() => handleAnularPayment(selectedPayment, 'reactivar')}>Reactivar factura</Button>
                    )}
                    <Button onClick={() => setDetailDialogOpen(false)}>Cerrar</Button>
                </DialogActions>
            </Dialog>

            {/* Dialog de anulación / reversión con motivo obligatorio */}
            <Dialog open={statusDialogOpen} onClose={() => setStatusDialogOpen(false)} maxWidth="sm" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    {statusDialogMode === 'anular' ? <BlockIcon color="warning" /> : <RestoreIcon color="primary" />}
                    {statusDialogMode === 'anular' ? 'Anular factura' : 'Reactivar factura'}
                </DialogTitle>
                <DialogContent>
                    {statusTarget && (
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                            {statusTarget.client?.fullName || 'Cliente desconocido'} — {formatCurrency(statusTarget.amount)} ({statusTarget.paymentMonth} {statusTarget.paymentYear})
                        </Typography>
                    )}
                    <Alert severity={statusDialogMode === 'anular' ? 'warning' : 'info'} sx={{ mb: 2 }}>
                        {statusDialogMode === 'anular'
                            ? 'La factura quedará como anulada: deja de cobrarse y no se incluye en el arrastre de saldo anterior.'
                            : 'La factura vuelve al estado que tenía antes de la anulación.'}
                    </Alert>
                    <TextField
                        autoFocus
                        fullWidth
                        required
                        multiline
                        minRows={2}
                        label="Motivo"
                        placeholder={statusDialogMode === 'anular' ? 'Ej: cobro duplicado, servicio no prestado…' : 'Ej: anulación por error…'}
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                        helperText="Obligatorio: queda registrado quién, cuándo y por qué."
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setStatusDialogOpen(false)} disabled={statusSaving}>Cancelar</Button>
                    <Button
                        variant="contained"
                        color={statusDialogMode === 'anular' ? 'warning' : 'primary'}
                        onClick={handleConfirmStatusChange}
                        disabled={statusSaving || !statusReason.trim()}
                    >
                        {statusSaving ? 'Guardando…' : (statusDialogMode === 'anular' ? 'Anular' : 'Reactivar')}
                    </Button>
                </DialogActions>
            </Dialog>
        {/* Dialog para selección de mes/año al entrar */}
            <Dialog open={monthDialogOpen} maxWidth="xs" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <CalendarMonthIcon sx={{ color: 'primary.main' }} />
                    Seleccionar Mes de Trabajo
                </DialogTitle>
                <DialogContent>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                        Elija el período de facturación que desea consultar o gestionar.
                    </Typography>
                    <Grid container spacing={2}>
                        <Grid item xs={12}>
                            <TextField
                                select
                                fullWidth
                                label="Mes"
                                value={draftMonth}
                                onChange={(e) => setDraftMonth(e.target.value)}
                                size="small"
                            >
                                {MONTHS.map(month => (
                                    <MenuItem key={month} value={month}>
                                        {month.charAt(0).toUpperCase() + month.slice(1)}
                                    </MenuItem>
                                ))}
                            </TextField>
                        </Grid>
                        <Grid item xs={12}>
                            <TextField
                                select
                                fullWidth
                                label="Año"
                                value={draftYear}
                                onChange={(e) => setDraftYear(Number(e.target.value))}
                                size="small"
                            >
                                {[2024, 2025, 2026, 2027].map(year => (
                                    <MenuItem key={year} value={year}>{year}</MenuItem>
                                ))}
                            </TextField>
                        </Grid>
                    </Grid>
                </DialogContent>
                <DialogActions sx={{ px: 3, pb: 2 }}>
                    <Button onClick={handleConfirmPeriod} variant="contained" color="primary" fullWidth sx={{ textTransform: 'none' }}>
                        Cargar Facturación
                    </Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
};

export default MonthlyBilling;
