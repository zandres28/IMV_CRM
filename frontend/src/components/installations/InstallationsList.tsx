import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
    Paper,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    IconButton,
    Button,
    Typography,
    Box,
    Chip,
    Snackbar,
    Alert,
    TablePagination,
    TextField,
    useMediaQuery,
    useTheme,
    Card,
    CardContent,
    Divider,
    Grid,
    CircularProgress,
    Tooltip,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogContentText,
    DialogActions
} from '@mui/material';
import AuthService from '../../services/AuthService';
import {
    Add as AddIcon,
    Edit as EditIcon,
    History as HistoryIcon,
    Search as SearchIcon,
    Delete as DeleteIcon,
    RestartAlt as RestartAltIcon,
    Sync as SyncIcon,
    Wifi as WifiIcon,
    WifiOff as WifiOffIcon,
    HealthAndSafety as HealthIcon,
    PauseCircleOutline as PauseCircleOutlineIcon,
    PlayCircleOutline as PlayCircleOutlineIcon
} from '@mui/icons-material';
import { Installation, InstallationService } from '../../services/InstallationService';
import { InstallationForm } from './InstallationForm';
import { SpeedHistoryDialog } from './SpeedHistoryDialog';
import { formatLocalDate } from '../../utils/dateUtils';
import { Client } from '../../types/Client';

interface InstallationsListProps {
    clientId: number;
    client?: Client;
    onChange?: () => void;
}

export const InstallationsList: React.FC<InstallationsListProps> = ({ clientId, client, onChange }) => {
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
    const [installations, setInstallations] = useState<Installation[]>([]);
    const [filteredInstallations, setFilteredInstallations] = useState<Installation[]>([]);
    const [selectedInstallation, setSelectedInstallation] = useState<Installation | null>(null);
    const [openForm, setOpenForm] = useState(false);
    const [openSpeedHistory, setOpenSpeedHistory] = useState(false);
    const [page, setPage] = useState(0);
    const [rowsPerPage, setRowsPerPage] = useState(5);
    const [searchTerm, setSearchTerm] = useState('');
    const [onuStatusMap, setOnuStatusMap] = useState<Record<number, { onlineStatus: string; isOnline: boolean } | null>>({});
    const [loadingOnuStatus, setLoadingOnuStatus] = useState(false);

    const [notificationOpen, setNotificationOpen] = useState(false);
    const [notificationMessage, setNotificationMessage] = useState('');
    const [notificationSeverity, setNotificationSeverity] = useState<'success' | 'error' | 'info' | 'warning'>('success');

    const [oltHealth, setOltHealth] = useState<{ status: string; details: string } | null>(null);
    const [checkingHealth, setCheckingHealth] = useState(false);
    const [syncingOltId, setSyncingOltId] = useState<number | null>(null);
    const [syncingPending, setSyncingPending] = useState(false);

    // Pausa temporal (vacaciones/emergencia): la ONU se apaga y no se cobra.
    const [pauseTarget, setPauseTarget] = useState<Installation | null>(null);
    const [pauseUntil, setPauseUntil] = useState('');
    const [pauseNotes, setPauseNotes] = useState('');
    const [pauseSaving, setPauseSaving] = useState(false);

    const notify = (message: string, severity: 'success' | 'error' | 'info' | 'warning' = 'success') => {
        setNotificationMessage(message);
        setNotificationSeverity(severity);
        setNotificationOpen(true);
    };

    const getOpenPause = (installation: Installation) => {
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        return installation.serviceSuspensions?.find(
            suspension => suspension.type === 'pausa' && (!suspension.endDate || suspension.endDate >= today)
        );
    };

    const handlePause = async () => {
        if (!pauseTarget) return;
        setPauseSaving(true);
        try {
            await InstallationService.pause(pauseTarget.id, pauseUntil || undefined, pauseNotes || undefined);
            notify(pauseUntil
                ? `Servicio pausado. Se reanudará automáticamente el ${pauseUntil}.`
                : 'Servicio pausado. Se reanudará cuando se indique.');
            setPauseTarget(null);
            await loadInstallations();
            onChange?.();
        } catch (error: any) {
            notify(error?.response?.data?.message || 'Error al pausar el servicio.', 'error');
        } finally {
            setPauseSaving(false);
        }
    };

    const handleResume = async (installation: Installation) => {
        if (!window.confirm('¿Reanudar el servicio ahora? La ONU se activará en la OLT y la factura del mes se recalcula.')) return;
        try {
            await InstallationService.resume(installation.id);
            notify('Servicio reanudado correctamente.');
            await loadInstallations();
            onChange?.();
        } catch (error: any) {
            notify(error?.response?.data?.message || 'Error al reanudar el servicio.', 'error');
        }
    };

    const requestedPlanPrefill = useMemo<Partial<Installation> | undefined>(() => {
        if (!client || !client.requestedPlanName) {
            return undefined;
        }

        const monthlyFee = client.requestedPlanMonthlyFee != null ? Number(client.requestedPlanMonthlyFee) : undefined;
        const installationFee = client.requestedInstallationFee != null ? Number(client.requestedInstallationFee) : undefined;

        return {
            servicePlanId: client.requestedPlanId ?? undefined,
            serviceType: client.requestedPlanName || '',
            speedMbps: client.requestedPlanSpeedMbps ?? 0,
            monthlyFee: monthlyFee ?? 0,
            installationFee: installationFee ?? undefined,
        };
    }, [client]);

    const handleOpenNewForm = useCallback(() => {
        setSelectedInstallation(null);
        setOpenForm(true);
    }, []);

    const loadInstallations = useCallback(async (showDeleted = false) => {
        try {
            const data = await InstallationService.getByClient(clientId, { includeDeleted: showDeleted });
            setInstallations(data);
            setFilteredInstallations(data);
            
            // Si no hay instalaciones, abrir formulario automáticamente para cliente nuevo
            // Solo si NO es técnico (los técnicos no crean instalaciones)
            if (data.length === 0 && !AuthService.hasRole('Technician')) {
                handleOpenNewForm();
            }

            // Cargar estado de TODAS las ONUs en UNA sola llamada (batch)
            setLoadingOnuStatus(true);
            try {
                const allOnuStatus = await InstallationService.getAllOnuStatus();
                const statusMap: Record<number, { onlineStatus: string; isOnline: boolean } | null> = {};
                
                data.forEach((inst) => {
                    if (inst.onuSerialNumber) {
                        const sn = inst.onuSerialNumber.toUpperCase();
                        const onuData = allOnuStatus[sn];
                        if (onuData) {
                            statusMap[inst.id] = {
                                onlineStatus: onuData.state || 'unknown',
                                isOnline: onuData.state === 'Online'
                            };
                        } else {
                            statusMap[inst.id] = null;
                        }
                    } else {
                        statusMap[inst.id] = null;
                    }
                });
                
                setOnuStatusMap(statusMap);
            } catch (err) {
                console.error('Error obteniendo estados de ONUs (batch):', err);
                // Fallback: mapa vacío
                const emptyMap: Record<number, null> = {};
                data.forEach(inst => { emptyMap[inst.id] = null; });
                setOnuStatusMap(emptyMap);
            }
            setLoadingOnuStatus(false);
        } catch (error: any) {
            console.error('Error al cargar las instalaciones:', error);
            const msg = error?.response?.data?.message || error?.message || 'Error al cargar las instalaciones';
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
            setLoadingOnuStatus(false);
        }
    }, [clientId, handleOpenNewForm]);

    const fetchOnuStatus = useCallback(async (installation: Installation) => {
        if (!installation.onuSerialNumber) return;
        
        setOnuStatusMap(prev => ({ ...prev, [installation.id]: null }));
        setLoadingOnuStatus(true);
        try {
            const status = await InstallationService.getOnuStatus(installation.id, true); // force=true
            setOnuStatusMap(prev => ({ ...prev, [installation.id]: {
                onlineStatus: status.onlineStatus,
                isOnline: status.isOnline
            }}));
        } catch {
            setOnuStatusMap(prev => ({ ...prev, [installation.id]: { onlineStatus: 'unknown', isOnline: false } }));
        } finally {
            setLoadingOnuStatus(false);
        }
    }, []);

    useEffect(() => {
        loadInstallations(false);
    }, [loadInstallations]);

    const filterInstallations = useCallback(() => {
        const filtered = installations.filter((inst) => {
            const searchLower = searchTerm.toLowerCase();
            return (
                inst.serviceType.toLowerCase().includes(searchLower) ||
                inst.technician.toLowerCase().includes(searchLower) ||
                inst.serviceStatus.toLowerCase().includes(searchLower) ||
                inst.speedMbps.toString().includes(searchLower)
            );
        });
        setFilteredInstallations(filtered);
        setPage(0);
    }, [installations, searchTerm]);

    useEffect(() => {
        filterInstallations();
    }, [filterInstallations]);

    const handleChangePage = (_event: unknown, newPage: number) => {
        setPage(newPage);
    };

    const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
        setRowsPerPage(parseInt(event.target.value, 10));
        setPage(0);
    };

    const handleCreateInstallation = async (installation: Partial<Installation>) => {
        try {
            await InstallationService.create(installation);
            setNotificationMessage('Instalación creada correctamente');
            setNotificationSeverity('success');
            setNotificationOpen(true);
            loadInstallations();
            onChange?.();
        } catch (error: any) {
            console.error('Error al crear la instalación:', error);
            const msg = error?.response?.data?.message || 'Error al crear la instalación';
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        }
    };

    const handleUpdateInstallation = async (installation: Partial<Installation>) => {
        try {
            if (selectedInstallation) {
                await InstallationService.update(selectedInstallation.id, installation);
                setNotificationMessage('Instalación actualizada correctamente');
                setNotificationSeverity('success');
                setNotificationOpen(true);
                loadInstallations();
                onChange?.();
            }
        } catch (error: any) {
            console.error('Error al actualizar la instalación:', error);
            const msg = error?.response?.data?.message || 'Error al actualizar la instalación';
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        }
    };

    const handleEdit = (installation: Installation) => {
        setSelectedInstallation(installation);
        setOpenForm(true);
    };

    const handleViewSpeedHistory = (installation: Installation) => {
        setSelectedInstallation(installation);
        setOpenSpeedHistory(true);
    };

    const formatDate = (date: string) => {
        return formatLocalDate(date);
    };

    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat('es-CO', {
            style: 'currency',
            currency: 'COP'
        }).format(amount);
    };

    const handleDelete = async (installation: Installation) => {
        const confirmed = window.confirm('¿Eliminar esta instalación? Esta acción no se puede deshacer.');
        if (!confirmed) return;

        try {
            await InstallationService.delete(installation.id);
            setNotificationMessage('Instalación eliminada (soft) correctamente');
            setNotificationSeverity('success');
            setNotificationOpen(true);
            await loadInstallations(false);
            onChange?.();
        } catch (error: any) {
            console.error('Error al eliminar la instalación:', error);
            const data = error?.response?.data;
            const base = data?.message || 'Error al eliminar la instalación';
            const hint = data?.hint ? ` (${data.hint})` : '';
            setNotificationMessage(`${base}${hint}`);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        }
    };

    const handleRestore = async (installation: Installation) => {
        const confirmed = window.confirm('¿Restaurar esta instalación?');
        if (!confirmed) return;
        try {
            await InstallationService.restore(installation.id);
            setNotificationMessage('Instalación restaurada correctamente');
            setNotificationSeverity('success');
            setNotificationOpen(true);
            await loadInstallations(false);
            onChange?.();
        } catch (error: any) {
            console.error('Error al restaurar instalación:', error);
            const msg = error?.response?.data?.message || 'Error al restaurar la instalación';
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        }
    };

    const handleToggleService = async (installation: Installation) => {
        if (!installation.onuSerialNumber) {
            setNotificationMessage('No se puede cambiar el servicio de una instalación sin número de serie de ONU.');
            setNotificationSeverity('error');
            setNotificationOpen(true);
            return;
        }

        const isSuspended = installation.serviceStatus === 'suspendido';
        const action = isSuspended ? 'enable' : 'disable'; // If suspended, enable. If active (or cancelled?), disable.
        // Actually, logic is: 'active' -> 'disable'. 'suspended' -> 'enable'.
        // If cancelled, what? Probably stay cancelled. But let's assume active/suspended toggle.

        const actionText = isSuspended ? 'hablitar' : 'suspender';
        
        const confirmed = window.confirm(`¿Estás seguro de que deseas ${actionText} el servicio de internet en la OLT? Esta acción modificará el estado en el CRM también.`);
        if (!confirmed) return;

        try {
            setNotificationMessage(`Procesando solicitud para ${actionText} servicio...`);
            setNotificationSeverity('info');
            setNotificationOpen(true);

            // Call to backend to execute expect commands
            // The backend handles the OLT commands.
            // But does the backend update the status in the DB?
            // Usually yes if the controller does it.
            // Let me re-verify OltController logic. 
            // In a previous turn, I created OltController.
            // And InstallationService has toggleOltService which calls `olt-service`.
            // The user wants the button directly.
            // I'll assume the backend handles the status update too, or I update it manually here.
            
            // Wait, looking at InstallationService.ts... 
            // toggleOltService: async (id: number, action: 'enable' | 'disable')
            
            await InstallationService.toggleOltService(installation.id, action);

            setNotificationMessage(`Servicio ${isSuspended ? 'habilitado' : 'suspendido'} correctamente.`);
            setNotificationSeverity('success');
            setNotificationOpen(true);
            
            // Reload to reflect new status
            await loadInstallations();
            onChange?.();
        } catch (error: any) {
            console.error(`Error al ${actionText} el servicio:`, error);
            const msg = error?.response?.data?.message || `Error al conectar con la OLT o enviar el comando.`;
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        }
    };

    const handleReboot = async (installationId: number) => {
        const confirmed = window.confirm('¿Estás seguro de que deseas reiniciar la ONU?');
        if (!confirmed) return;

        try {
            setNotificationMessage('Iniciando reinicio de ONU...');
            setNotificationSeverity('info');
            setNotificationOpen(true);

            await InstallationService.rebootOnu(installationId);

            setNotificationMessage('Comando de reinicio enviado correctamente.');
            setNotificationSeverity('success');
            setNotificationOpen(true);
        } catch (error: any) {
            console.error('Error al reiniciar la ONU:', error);
            const msg = error?.response?.data?.message || 'Error al conectar con la OLT o enviar el comando.';
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        }
    };

    // Sincroniza la ONU con la OLT: busca el SN en la OLT, renombra la
    // descripción con el nombre del cliente y completa ponId/onuId en el CRM
    const handleSyncOlt = async (installation: Installation) => {
        if (!installation.onuSerialNumber) {
            setNotificationMessage('No se puede sincronizar una instalación sin número de serie de ONU.');
            setNotificationSeverity('error');
            setNotificationOpen(true);
            return;
        }

        const confirmed = window.confirm(
            '¿Sincronizar esta ONU con la OLT?\n\n' +
            '1. Se buscará el SN en la OLT.\n' +
            '2. Se renombrará con el nombre del cliente.\n' +
            '3. Se completarán PonId / OnuId en el CRM.'
        );
        if (!confirmed) return;

        try {
            setSyncingOltId(installation.id);
            setNotificationMessage('Sincronizando con la OLT...');
            setNotificationSeverity('info');
            setNotificationOpen(true);

            const result = await InstallationService.syncOlt(installation.id);
            const d = result.data;

            const parts = [
                d.renamed ? `ONU renombrada a "${d.newDesc}"` : `ONU ya estaba nombrada`,
                `PonId ${d.ponId} / OnuId ${d.onuId}`,
            ];
            if (d.updatedFields.length > 0) parts.push(`CRM actualizado: ${d.updatedFields.join(', ')}`);

            setNotificationMessage(parts.join(' · '));
            setNotificationSeverity('success');
            setNotificationOpen(true);

            await loadInstallations();
            onChange?.();
        } catch (error: any) {
            console.error('Error al sincronizar ONU con la OLT:', error);
            const msg = error?.response?.data?.message || 'Error al conectar con la OLT o sincronizar la ONU.';
            setNotificationMessage(msg);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        } finally {
            setSyncingOltId(null);
        }
    };

    const handleSyncPending = async () => {
        try {
            setSyncingPending(true);
            const result = await InstallationService.syncPendingOnus();
            setNotificationMessage(
                result.checked === 0
                    ? 'No hay ONU pendientes por enlazar.'
                    : `${result.checked} pendientes · ${result.matched} enlazadas · ${result.renamed} renombradas en la OLT.`
            );
            setNotificationSeverity(result.matched > 0 ? 'success' : 'info');
            setNotificationOpen(true);
            await loadInstallations();
            onChange?.();
        } catch (error: any) {
            setNotificationMessage(error?.response?.data?.message || 'Error al conectar con la OLT.');
            setNotificationSeverity('error');
            setNotificationOpen(true);
        } finally {
            setSyncingPending(false);
        }
    };

    const handleCheckOltHealth = async () => {
        setCheckingHealth(true);
        setOltHealth(null);
        try {
            const result = await InstallationService.checkOltHealth();
            setOltHealth({ status: result.status, details: result.details });
            setNotificationMessage(`OLT: ${result.status.toUpperCase()} — ${result.details}`);
            setNotificationSeverity(result.status === 'online' ? 'success' : result.status === 'web_hung' ? 'warning' : 'error');
            setNotificationOpen(true);
        } catch (error: any) {
            const msg = error?.response?.data?.message || error?.message || 'Error al verificar OLT';
            setOltHealth({ status: 'error', details: msg });
            setNotificationMessage(`Error OLT: ${msg}`);
            setNotificationSeverity('error');
            setNotificationOpen(true);
        } finally {
            setCheckingHealth(false);
        }
    };

    const getStatusChipProps = (status: string) => {
        const statusMap: Record<string, { label: string; color: 'success' | 'warning' | 'error' }> = {
            activo: { label: 'Activo', color: 'success' },
            suspendido: { label: 'Suspendido', color: 'warning' },
            retirado: { label: 'Retirado', color: 'error' }
        };
        return statusMap[status] || { label: status, color: 'default' };
    };

    const paginatedInstallations = filteredInstallations.slice(
        page * rowsPerPage,
        page * rowsPerPage + rowsPerPage
    );

    return (
        <Paper sx={{ p: 0, borderRadius: 2, boxShadow: '0 .15rem 1.75rem 0 rgba(58,59,69,.15)', overflow: 'hidden' }}>
            {client?.requestedPlanName && installations.length === 0 && (
                <Alert severity="info" sx={{ m: 2 }}>
                    Solicitud web pendiente: <strong>{client.requestedPlanName}</strong>
                    {client.requestedPlanSpeedMbps ? ` (${client.requestedPlanSpeedMbps} Mbps)` : ''}. Cuota sugerida {client.requestedPlanMonthlyFee != null ? formatCurrency(Number(client.requestedPlanMonthlyFee)) : 'N/D'} · instalación {client.requestedInstallationFee != null ? formatCurrency(Number(client.requestedInstallationFee)) : 'N/D'}.
                </Alert>
            )}
            <Box sx={{ p: 2, borderBottom: '1px solid #e3e6f0', bgcolor: '#f8f9fc', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 800, color: '#4e73df', textTransform: 'uppercase', fontSize: '0.75rem' }}>Listado de Instalaciones</Typography>
                <Box display="flex" gap={1}>
                    <TextField
                        placeholder="Buscar..."
                        variant="outlined"
                        size="small"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        InputProps={{
                            startAdornment: <SearchIcon sx={{ mr: 1, color: '#d1d3e2', fontSize: 18 }} />,
                            sx: { fontSize: '0.75rem', bgcolor: '#fff' }
                        }}
                        sx={{ width: 200 }}
                    />
                    {AuthService.hasPermission('installations.edit') && (
                        <Button
                            variant="outlined"
                            size="small"
                            startIcon={syncingPending ? <CircularProgress size={14} /> : <SyncIcon />}
                            onClick={handleSyncPending}
                            disabled={syncingPending}
                            sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', color: '#00A88A', borderColor: '#00D4A6' }}
                            title="Enlaza las ONU escaneadas que ya aparecen en la OLT"
                        >
                            Enlazar ONUs
                        </Button>
                    )}
                    <Button
                        variant="outlined"
                        size="small"
                        startIcon={checkingHealth ? <CircularProgress size={14} /> : <HealthIcon />}
                        onClick={handleCheckOltHealth}
                        disabled={checkingHealth}
                        sx={{
                            textTransform: 'none',
                            fontWeight: 700,
                            fontSize: '0.75rem',
                            borderColor: oltHealth?.status === 'online' ? '#1cc88a' : oltHealth?.status === 'web_hung' ? '#f6c23e' : '#e74a3b',
                            color: oltHealth?.status === 'online' ? '#1cc88a' : oltHealth?.status === 'web_hung' ? '#f6c23e' : '#858796',
                            '&:hover': {
                                borderColor: oltHealth?.status === 'online' ? '#17a06e' : '#d4a017',
                                bgcolor: 'rgba(0,0,0,0.02)'
                            }
                        }}
                    >
                        OLT {oltHealth ? (oltHealth.status === 'online' ? 'OK' : oltHealth.status === 'web_hung' ? 'HUNG' : 'DOWN') : 'Check'}
                    </Button>
                    {AuthService.hasPermission('installations.edit') && (
                        <Button
                            variant="contained"
                            size="small"
                            startIcon={<AddIcon />}
                            onClick={handleOpenNewForm}
                            sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem' }}
                        >
                            Nueva
                        </Button>
                    )}
                </Box>
            </Box>

            {isMobile ? (
                <Box sx={{ p: 1, bgcolor: '#f8f9fc' }}>
                    {paginatedInstallations.map((installation) => (
                        <Card 
                            key={installation.id} 
                            sx={{ 
                                mb: 2, 
                                borderRadius: 2,
                                borderLeft: `4px solid ${installation.isDeleted ? '#e74a3b' : (installation.serviceStatus === 'activo' ? '#1cc88a' : (installation.serviceStatus === 'suspendido' ? '#f6c23e' : '#e74a3b'))}`,
                                boxShadow: '0 0.15rem 1.75rem 0 rgba(58, 59, 69, 0.1)'
                            }}
                        >
                            <CardContent sx={{ p: '12px !important' }}>
                                <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
                                    <Typography sx={{ fontWeight: 800, fontSize: '0.85rem', color: '#4e73df' }}>
                                        {installation.serviceType}
                                    </Typography>
                                    <Chip
                                        label={installation.isDeleted ? "ELIMINADA" : getStatusChipProps(installation.serviceStatus).label.toUpperCase()}
                                        size="small"
                                        sx={{ 
                                            height: 20, 
                                            fontSize: '0.6rem', 
                                            fontWeight: 800,
                                            bgcolor: installation.isDeleted ? '#e74a3b' : (installation.serviceStatus === 'activo' ? '#1cc88a20' : '#f6c23e20'),
                                            color: installation.isDeleted ? 'white' : (installation.serviceStatus === 'activo' ? '#1cc88a' : '#f6c23e'),
                                            border: installation.isDeleted ? 'none' : `1px solid ${installation.serviceStatus === 'activo' ? '#1cc88a' : '#f6c23e'}`
                                        }}
                                    />
                                </Box>
                                
                                <Grid container spacing={1}>
                                    <Grid item xs={6}>
                                        <Typography variant="caption" color="textSecondary" sx={{ fontSize: '0.65rem', textTransform: 'uppercase', fontWeight: 700 }}>ONU SN</Typography>
                                        <Typography variant="body2" sx={{ fontSize: '0.75rem', fontWeight: 600, color: '#5a5c69' }}>{installation.onuSerialNumber || '-'}</Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                        <Typography variant="caption" color="textSecondary" sx={{ fontSize: '0.65rem', textTransform: 'uppercase', fontWeight: 700 }}>NAP</Typography>
                                        <Box>{installation.napLabel ? <Chip label={installation.napLabel} size="small" variant="outlined" sx={{ height: 16, fontSize: '0.55rem', fontWeight: 800, borderColor: '#4e73df', color: '#4e73df' }} /> : '-'}</Box>
                                    </Grid>
                                    <Grid item xs={6}>
                                        <Typography variant="caption" color="textSecondary" sx={{ fontSize: '0.65rem', textTransform: 'uppercase', fontWeight: 700 }}>Mensual</Typography>
                                        <Typography variant="body2" sx={{ fontSize: '0.75rem', fontWeight: 700, color: '#1cc88a' }}>{formatCurrency(installation.monthlyFee)}</Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                        <Typography variant="caption" color="textSecondary" sx={{ fontSize: '0.65rem', textTransform: 'uppercase', fontWeight: 700 }}>ID (P/O)</Typography>
                                        <Typography variant="body2" sx={{ fontSize: '0.75rem', fontWeight: 600 }}>{installation.ponId}/{installation.onuId}</Typography>
                                    </Grid>
                                </Grid>

                                <Box mt={1}>
                                    {(() => {
                                        const onuStatus = onuStatusMap[installation.id];
                                        if (loadingOnuStatus) return <CircularProgress size={14} />;
                                        if (!onuStatus) return null;
                                        return (
                                            <Box display="flex" alignItems="center" gap={0.5}>
                                                <Chip
                                                    label={onuStatus.isOnline ? 'ONU ONLINE' : 'ONU OFFLINE'}
                                                    icon={onuStatus.isOnline ? <WifiIcon /> : <WifiOffIcon />}
                                                    sx={{
                                                        height: 20,
                                                        fontSize: '0.6rem',
                                                        fontWeight: 800,
                                                        bgcolor: onuStatus.isOnline ? '#1cc88a20' : '#e74a3b20',
                                                        color: onuStatus.isOnline ? '#1cc88a' : '#e74a3b',
                                                        border: `1px solid ${onuStatus.isOnline ? '#1cc88a' : '#e74a3b'}`
                                                    }}
                                                    size="small"
                                                />
                                                <Tooltip title="Forzar refresco (bypass cache OLT)">
                                                    <IconButton size="small" onClick={() => fetchOnuStatus(installation)} sx={{ color: '#6B7290', p: 0.25 }}>
                                                        <SyncIcon fontSize="small" />
                                                    </IconButton>
                                                </Tooltip>
                                            </Box>
                                        );
                                    })()}
                                </Box>

                                <Divider sx={{ my: 1, opacity: 0.5 }} />

                                <Box display="flex" justifyContent="flex-end" gap={0.5}>
                                    {AuthService.hasPermission('installations.edit') ? (
                                        <>
                                            <IconButton size="small" onClick={() => handleEdit(installation)} disabled={installation.isDeleted} sx={{ color: '#4e73df' }} title="Editar"><EditIcon fontSize="small" /></IconButton>
                                            <IconButton size="small" onClick={() => handleViewSpeedHistory(installation)} disabled={installation.isDeleted} sx={{ color: '#36b9cc' }} title="Historial"><HistoryIcon fontSize="small" /></IconButton>
                                            <IconButton size="small" onClick={() => handleReboot(installation.id)} disabled={installation.isDeleted || !installation.onuSerialNumber} sx={{ color: '#f6c23e' }} title="Reiniciar ONU"><RestartAltIcon fontSize="small" /></IconButton>
                                            <IconButton size="small" onClick={() => handleSyncOlt(installation)} disabled={installation.isDeleted || !installation.onuSerialNumber || syncingOltId === installation.id} sx={{ color: '#00D4A6' }} title="Sincronizar con OLT (renombrar + PonId/OnuId)">{syncingOltId === installation.id ? <CircularProgress size={14} /> : <SyncIcon fontSize="small" />}</IconButton>
                                            {getOpenPause(installation) ? (
                                                <IconButton size="small" onClick={() => handleResume(installation)} disabled={installation.isDeleted} sx={{ color: '#1cc88a' }} title={`Reanudar pausa${getOpenPause(installation)?.endDate ? ` (hasta ${getOpenPause(installation)?.endDate})` : ''}`}><PlayCircleOutlineIcon fontSize="small" /></IconButton>
                                            ) : (
                                                <IconButton size="small" onClick={() => setPauseTarget(installation)} disabled={installation.isDeleted || installation.serviceStatus === 'retirado'} sx={{ color: '#6f42c1' }} title="Pausar servicio (vacaciones/emergencia)"><PauseCircleOutlineIcon fontSize="small" /></IconButton>
                                            )}
                                            <IconButton size="small" onClick={() => handleToggleService(installation)} disabled={installation.isDeleted || !installation.onuSerialNumber} sx={{ color: installation.serviceStatus === 'suspendido' ? '#1cc88a' : '#858796' }} title={installation.serviceStatus === 'suspendido' ? 'Habilitar Servicio' : 'Suspender Servicio'}>
                                                {installation.serviceStatus === 'suspendido' ? <WifiIcon fontSize="small" /> : <WifiOffIcon fontSize="small" />}
                                            </IconButton>
                                            <IconButton size="small" onClick={() => handleDelete(installation)} disabled={installation.isDeleted} sx={{ color: '#e74a3b' }} title="Eliminar"><DeleteIcon fontSize="small" /></IconButton>
                                            {installation.isDeleted && (
                                                <Button size="small" variant="outlined" onClick={() => handleRestore(installation)} sx={{ fontSize: '0.6rem', py: 0 }}>Restaurar</Button>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <IconButton size="small" onClick={() => handleReboot(installation.id)} disabled={installation.isDeleted || !installation.onuSerialNumber} sx={{ color: '#f6c23e' }} title="Reiniciar ONU"><RestartAltIcon fontSize="small" /></IconButton>
                                            <IconButton size="small" onClick={() => handleViewSpeedHistory(installation)} disabled={installation.isDeleted} sx={{ color: '#36b9cc' }} title="Historial"><HistoryIcon fontSize="small" /></IconButton>
                                        </>
                                    )}
                                </Box>
                            </CardContent>
                        </Card>
                    ))}
                    <TablePagination
                        rowsPerPageOptions={[5, 10, 25]}
                        component="div"
                        count={filteredInstallations.length}
                        rowsPerPage={rowsPerPage}
                        page={page}
                        onPageChange={handleChangePage}
                        onRowsPerPageChange={handleChangeRowsPerPage}
                        labelRowsPerPage=""
                    />
                </Box>
            ) : (
                <TableContainer>
                <Table size="small">
                    <TableHead sx={{ bgcolor: '#f8f9fc' }}>
                        <TableRow>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Servicio</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>ONU SN</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>NAP</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Fecha</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Técnico</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>ID (P/O)</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Mensual</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Costo</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>ONU</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Estado</TableCell>
                            <TableCell sx={{ fontWeight: 800, fontSize: '0.65rem', color: '#4e73df', textTransform: 'uppercase' }}>Acciones</TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {paginatedInstallations.map((installation, index) => (
                            <TableRow 
                                key={installation.id}
                                sx={{ 
                                    backgroundColor: installation.isDeleted ? '#ffebee' : 'transparent',
                                    '&:hover': {
                                        backgroundColor: '#f8f9fc'
                                    },
                                    borderBottom: '1px solid #e3e6f0'
                                }}
                            >
                                <TableCell sx={{ fontSize: '0.7rem', fontWeight: 700, color: '#5a5c69' }}>{installation.serviceType}</TableCell>
                                <TableCell sx={{ fontSize: '0.7rem', color: '#4e73df', fontWeight: 600 }}>{installation.onuSerialNumber || '-'}</TableCell>
                                <TableCell sx={{ fontSize: '0.7rem' }}>
                                    {installation.napLabel ? <Chip label={installation.napLabel} size="small" variant="outlined" sx={{ height: 18, fontSize: '0.6rem', fontWeight: 800, borderColor: '#4e73df', color: '#4e73df' }} /> : '-'}
                                </TableCell>
                                <TableCell sx={{ fontSize: '0.7rem' }}>{formatDate(installation.installationDate)}</TableCell>
                                <TableCell sx={{ fontSize: '0.7rem' }}>{installation.technician}</TableCell>
                                <TableCell sx={{ fontSize: '0.7rem' }}>{installation.ponId}/{installation.onuId}</TableCell>
                                <TableCell sx={{ fontSize: '0.7rem', fontWeight: 700 }}>{formatCurrency(installation.monthlyFee)}</TableCell>
                                <TableCell sx={{ fontSize: '0.7rem', fontWeight: 700 }}>{formatCurrency(installation.installationFee || 0)}</TableCell>
                                <TableCell>
                                    {(() => {
                                        const onuStatus = onuStatusMap[installation.id];

                                        if (loadingOnuStatus) {
                                            return <CircularProgress size={16} />;
                                        }

                                        if (!onuStatus) {
                                            return <Typography sx={{ fontSize: '0.65rem', color: '#858796' }}>—</Typography>;
                                        }

                                        return (
                                            <Box display="flex" alignItems="center" gap={0.5}>
                                                <Chip
                                                    label={onuStatus.isOnline ? 'ONLINE' : 'OFFLINE'}
                                                    icon={onuStatus.isOnline ? <WifiIcon /> : <WifiOffIcon />}
                                                    sx={{ 
                                                        height: 18, 
                                                        fontSize: '0.6rem', 
                                                        fontWeight: 800,
                                                        bgcolor: onuStatus.isOnline ? '#1cc88a20' : '#e74a3b20',
                                                        color: onuStatus.isOnline ? '#1cc88a' : '#e74a3b',
                                                        border: `1px solid ${onuStatus.isOnline ? '#1cc88a' : '#e74a3b'}`
                                                    }}
                                                    size="small"
                                                />
                                                <Tooltip title="Forzar refresco (bypass cache OLT)">
                                                    <IconButton size="small" onClick={() => fetchOnuStatus(installation)} sx={{ color: '#6B7290', p: 0.25 }}>
                                                        <SyncIcon fontSize="small" />
                                                    </IconButton>
                                                </Tooltip>
                                            </Box>
                                        );
                                    })()}
                                </TableCell>
                                <TableCell>
                                    {installation.isDeleted ? (
                                        <Chip label="ELIMINADA" sx={{ height: 18, fontSize: '0.6rem', fontWeight: 800, bgcolor: '#e74a3b', color: 'white' }} size="small" />
                                    ) : (
                                        <Chip
                                            label={getStatusChipProps(installation.serviceStatus).label.toUpperCase()}
                                            sx={{ 
                                                height: 18, 
                                                fontSize: '0.6rem', 
                                                fontWeight: 800,
                                                bgcolor: installation.serviceStatus === 'activo' ? '#1cc88a20' : installation.serviceStatus === 'suspendido' ? '#f6c23e20' : '#e74a3b20',
                                                color: installation.serviceStatus === 'activo' ? '#1cc88a' : installation.serviceStatus === 'suspendido' ? '#f6c23e' : '#e74a3b',
                                                border: `1px solid ${installation.serviceStatus === 'activo' ? '#1cc88a' : installation.serviceStatus === 'suspendido' ? '#f6c23e' : '#e74a3b'}`
                                            }}
                                            size="small"
                                        />
                                    )}
                                </TableCell>
                                <TableCell sx={{ py: 0.5 }}>
                                    {AuthService.hasPermission('installations.edit') ? (
                                        <>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleEdit(installation)}
                                                title="Editar"
                                                disabled={installation.isDeleted}
                                                sx={{ color: '#4e73df' }}
                                            >
                                                <EditIcon fontSize="small" />
                                            </IconButton>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleViewSpeedHistory(installation)}
                                                title="Historial de Velocidad"
                                                disabled={installation.isDeleted}
                                                sx={{ color: '#36b9cc' }}
                                            >
                                                <HistoryIcon fontSize="small" />
                                            </IconButton>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleReboot(installation.id)}
                                                title="Reiniciar ONU"
                                                disabled={installation.isDeleted || !installation.onuSerialNumber}
                                                sx={{ color: '#f6c23e' }}
                                            >
                                                <RestartAltIcon fontSize="small" />
                                            </IconButton>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleSyncOlt(installation)}
                                                title="Sincronizar con OLT (renombrar + PonId/OnuId)"
                                                disabled={installation.isDeleted || !installation.onuSerialNumber || syncingOltId === installation.id}
                                                sx={{ color: '#00D4A6' }}
                                            >
                                                {syncingOltId === installation.id ? <CircularProgress size={14} /> : <SyncIcon fontSize="small" />}
                                            </IconButton>
                                            {getOpenPause(installation) ? (
                                                <IconButton
                                                    size="small"
                                                    onClick={() => handleResume(installation)}
                                                    title={`Reanudar pausa${getOpenPause(installation)?.endDate ? ` (hasta ${getOpenPause(installation)?.endDate})` : ''}`}
                                                    disabled={installation.isDeleted}
                                                    sx={{ color: '#1cc88a' }}
                                                >
                                                    <PlayCircleOutlineIcon fontSize="small" />
                                                </IconButton>
                                            ) : (
                                                <IconButton
                                                    size="small"
                                                    onClick={() => setPauseTarget(installation)}
                                                    title="Pausar servicio (vacaciones/emergencia)"
                                                    disabled={installation.isDeleted || installation.serviceStatus === 'retirado'}
                                                    sx={{ color: '#6f42c1' }}
                                                >
                                                    <PauseCircleOutlineIcon fontSize="small" />
                                                </IconButton>
                                            )}
                                            <IconButton
                                                size="small"
                                                onClick={() => handleToggleService(installation)}
                                                title={installation.serviceStatus === 'suspendido' ? 'Habilitar Servicio' : 'Suspender Servicio'}
                                                disabled={installation.isDeleted || !installation.onuSerialNumber}
                                                sx={{ color: installation.serviceStatus === 'suspendido' ? '#1cc88a' : '#858796' }}
                                            >
                                                {installation.serviceStatus === 'suspendido' ? <WifiIcon fontSize="small" /> : <WifiOffIcon fontSize="small" />}
                                            </IconButton>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleDelete(installation)}
                                                title="Eliminar"
                                                disabled={installation.isDeleted}
                                                sx={{ color: '#e74a3b' }}
                                            >
                                                <DeleteIcon fontSize="small" />
                                            </IconButton>
                                            {installation.isDeleted && (
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    onClick={() => handleRestore(installation)}
                                                    sx={{ ml: 1, fontSize: '0.65rem' }}
                                                >Restaurar</Button>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleViewSpeedHistory(installation)}
                                                title="Historial de Velocidad"
                                                disabled={installation.isDeleted}
                                                sx={{ color: '#36b9cc' }}
                                            >
                                                <HistoryIcon fontSize="small" />
                                            </IconButton>
                                            <IconButton
                                                size="small"
                                                onClick={() => handleReboot(installation.id)}
                                                title="Reiniciar ONU"
                                                disabled={installation.isDeleted || !installation.onuSerialNumber}
                                                sx={{ color: '#f6c23e' }}
                                            >
                                                <RestartAltIcon fontSize="small" />
                                            </IconButton>
                                        </>
                                    )}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
                <TablePagination
                    rowsPerPageOptions={[5, 10, 25]}
                    component="div"
                    count={filteredInstallations.length}
                    rowsPerPage={rowsPerPage}
                    page={page}
                    onPageChange={handleChangePage}
                    onRowsPerPageChange={handleChangeRowsPerPage}
                    labelRowsPerPage="Filas por página:"
                    labelDisplayedRows={({ from, to, count }) => 
                        `${from}-${to} de ${count !== -1 ? count : `más de ${to}`}`
                    }
                />
            </TableContainer>
            )}

            <InstallationForm
                open={openForm}
                onClose={() => {
                    setOpenForm(false);
                    setSelectedInstallation(null);
                }}
                onSave={selectedInstallation ? handleUpdateInstallation : handleCreateInstallation}
                installation={selectedInstallation || undefined}
                clientId={clientId}
                prefillData={!selectedInstallation ? requestedPlanPrefill : undefined}
            />

            <Dialog open={!!pauseTarget} onClose={() => !pauseSaving && setPauseTarget(null)} maxWidth="xs" fullWidth>
                <DialogTitle>Pausar servicio</DialogTitle>
                <DialogContent>
                    <DialogContentText sx={{ mb: 2 }}>
                        La ONU se apagará en la OLT y no se cobrarán los días de la pausa. Si indicas una fecha,
                        el servicio se reanuda solo ese día; si la dejas vacía, se reanuda manualmente.
                    </DialogContentText>
                    <TextField
                        label="Reanudar el (opcional)"
                        type="date"
                        fullWidth
                        value={pauseUntil}
                        onChange={event => setPauseUntil(event.target.value)}
                        InputLabelProps={{ shrink: true }}
                        inputProps={{ min: new Date().toISOString().slice(0, 10) }}
                        sx={{ mb: 2 }}
                    />
                    <TextField
                        label="Motivo / nota (opcional)"
                        fullWidth
                        multiline
                        rows={2}
                        value={pauseNotes}
                        onChange={event => setPauseNotes(event.target.value)}
                        placeholder="Vacaciones, viaje, emergencia..."
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setPauseTarget(null)} disabled={pauseSaving}>Cancelar</Button>
                    <Button onClick={handlePause} variant="contained" disabled={pauseSaving}>
                        {pauseSaving ? 'Pausando...' : 'Pausar'}
                    </Button>
                </DialogActions>
            </Dialog>

            <Snackbar
                open={notificationOpen}
                autoHideDuration={4000}
                onClose={() => setNotificationOpen(false)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            >
                <Alert onClose={() => setNotificationOpen(false)} severity={notificationSeverity} sx={{ width: '100%' }}>
                    {notificationMessage}
                </Alert>
            </Snackbar>

            {selectedInstallation && (
                <SpeedHistoryDialog
                    open={openSpeedHistory}
                    onClose={() => setOpenSpeedHistory(false)}
                    speedHistory={selectedInstallation.speedHistory || []}
                />
            )}
        </Paper>
    );
};