import React, { useEffect, useState } from 'react';
import { Box, Card, CardContent, Chip, CircularProgress, IconButton, Tooltip, Typography } from '@mui/material';
import {
    ContentCopy as ContentCopyIcon,
    LiveTv as LiveTvIcon,
    OpenInNew as OpenInNewIcon,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { NetflixAccountService } from '../../services/NetflixAccountService';
import { ClientNetflixSlot, StreamingPlatform } from '../../types/NetflixAccount';
import { Client } from '../../types/Client';

interface Props {
    client: Client;
    platform?: StreamingPlatform;
}

export const NetflixCard: React.FC<Props> = ({ client, platform = 'netflix' }) => {
    const navigate = useNavigate();
    const [slots, setSlots] = useState<ClientNetflixSlot[]>([]);
    const [loading, setLoading] = useState(true);
    const meta = { fontSize: '0.68rem', color: '#6B7290' };
    const isPrime = platform === 'prime_video';
    const label = isPrime ? 'Prime Video' : 'Netflix';
    const accent = isPrime ? '#00A8E1' : '#E50914';
    const managePath = isPrime ? '/prime-video-accounts' : '/netflix-accounts';

    useEffect(() => {
        let mounted = true;
        setLoading(true);
        NetflixAccountService.getByClient(client.id, platform)
            .then((data) => mounted && setSlots(data))
            .catch(() => mounted && setSlots([]))
            .finally(() => mounted && setLoading(false));
        return () => {
            mounted = false;
        };
    }, [client.id, platform]);

    return (
        <Card sx={{ mb: 2, borderRadius: 3, boxShadow: '0 1px 0 rgba(14,19,48,0.04), 0 8px 24px -16px rgba(14,19,48,0.18)' }}>
            <CardContent sx={{ p: '16px !important' }}>
                <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
                    <Box display="flex" alignItems="center" gap={1}>
                        <LiveTvIcon sx={{ color: accent, fontSize: 20 }} />
                        <Typography sx={{ fontWeight: 800, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: '#0E1330' }}>
                            {label}
                        </Typography>
                    </Box>
                    <Box display="flex" alignItems="center" gap={0.5}>
                        <Chip
                            size="small"
                            label={loading ? '…' : `${slots.length} perfil${slots.length === 1 ? '' : 'es'}`}
                            sx={{
                                backgroundColor: slots.length > 0 ? 'rgba(0,212,166,0.12)' : 'rgba(107,114,144,0.12)',
                                color: slots.length > 0 ? '#009F80' : '#6B7290',
                                fontWeight: 700,
                                fontSize: '0.7rem',
                                height: 22,
                            }}
                        />
                        <Tooltip title={`Gestionar en Cuentas ${label}`}>
                            <IconButton size="small" onClick={() => navigate(managePath)} aria-label={`Gestionar cuentas ${label}`}>
                                <OpenInNewIcon sx={{ fontSize: 16 }} />
                            </IconButton>
                        </Tooltip>
                    </Box>
                </Box>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
                        <CircularProgress size={20} />
                    </Box>
                ) : slots.length === 0 ? (
                    <Typography variant="body2" color="textSecondary" sx={{ fontSize: '0.8rem' }}>
                        Este cliente no tiene perfiles de {label} asignados.
                    </Typography>
                ) : (
                    slots.map((slot) => (
                        <Box
                            key={slot.id}
                            sx={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 1.5,
                                py: 1,
                                px: 1.5,
                                mb: 1,
                                borderRadius: 2,
                                border: '1px solid rgba(0,212,166,0.25)',
                                backgroundColor: 'rgba(0,212,166,0.06)',
                            }}
                        >
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography sx={{ fontWeight: 700, fontSize: '0.8rem', color: '#0E1330' }}>
                                    {slot.profileName || `Perfil ${slot.slotIndex}`}
                                </Typography>
                                <Typography sx={{ fontSize: '0.72rem', color: '#6B7290' }} noWrap>
                                    {slot.account.email}
                                </Typography>
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, mt: 0.25 }}>
                                    {slot.assignedAt && (
                                        <Typography sx={meta}>
                                            Asignado {new Date(slot.assignedAt).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}
                                        </Typography>
                                    )}
                                    {slot.account.paymentMethod && (
                                        <Typography sx={meta}>Pago: {slot.account.paymentMethod}</Typography>
                                    )}
                                    <Typography
                                        sx={{
                                            ...meta,
                                            fontWeight: 700,
                                            color: slot.additionalService?.status === 'activo' ? '#009F80' : '#A15B00',
                                        }}
                                    >
                                        {slot.additionalService
                                            ? slot.additionalService.status === 'activo'
                                                ? `Servicio activo · $${slot.additionalService.monthlyFee.toLocaleString('es-CO')}`
                                                : 'Servicio inactivo'
                                            : 'Sin cargo asociado'}
                                    </Typography>
                                </Box>
                                {slot.account.notes && (
                                    <Typography sx={meta} noWrap title={slot.account.notes}>
                                        Nota: {slot.account.notes}
                                    </Typography>
                                )}
                            </Box>
                            <Tooltip title="Copiar PIN">
                                <Chip
                                    size="small"
                                    icon={<ContentCopyIcon sx={{ fontSize: 13 }} />}
                                    label={`PIN: ${slot.pin}`}
                                    onClick={() => navigator.clipboard?.writeText(slot.pin).catch(() => {})}
                                    sx={{
                                        cursor: 'pointer',
                                        backgroundColor: 'rgba(45,91,255,0.08)',
                                        color: '#2D5BFF',
                                        fontWeight: 700,
                                        fontSize: '0.7rem',
                                        '& .MuiChip-icon': { color: '#2D5BFF' },
                                    }}
                                />
                            </Tooltip>
                        </Box>
                    ))
                )}
            </CardContent>
        </Card>
    );
};