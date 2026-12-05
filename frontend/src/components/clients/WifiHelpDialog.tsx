import React from 'react';
import {
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Box,
    Typography,
    Alert,
    Divider,
} from '@mui/material';
import { Wifi as WifiIcon } from '@mui/icons-material';

interface WifiHelpDialogProps {
    open: boolean;
    onClose: () => void;
    clientName?: string;
}

const PASO = ({ n, children }: { n: number; children: React.ReactNode }) => (
    <Box display="flex" gap={1.5} mb={1.5}>
        <Box
            sx={{
                minWidth: 24,
                height: 24,
                borderRadius: '50%',
                bgcolor: 'primary.main',
                color: '#fff',
                fontSize: '0.75rem',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            {n}
        </Box>
        <Typography variant="body2">{children}</Typography>
    </Box>
);

export const WifiHelpDialog: React.FC<WifiHelpDialogProps> = ({ open, onClose, clientName }) => (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <WifiIcon color="primary" />
            Cambiar la contraseña del WiFi
        </DialogTitle>
        <DialogContent>
            <Typography variant="body2" color="text.secondary" mb={2}>
                Guía para el cliente{clientName ? ` ${clientName}` : ''}. Se hace desde la red WiFi del cliente, no desde la oficina.
            </Typography>

            <PASO n={1}>Conectarse a la red WiFi actual del cliente (no usar datos móviles).</PASO>
            <PASO n={2}>
                Abrir en el navegador <strong>http://192.168.101.1</strong>
            </PASO>
            <PASO n={3}>
                Ingresar usuario <strong>admin</strong> y contraseña <strong>admin</strong>
            </PASO>
            <PASO n={4}>Entrar a la sección WLAN / WiFi, cambiar el nombre de la red y la contraseña (mínimo 8 caracteres) y guardar.</PASO>
            <PASO n={5}>Reconectar los equipos (celulares, TV, cámaras) con la nueva contraseña.</PASO>

            <Divider sx={{ my: 2 }} />

            <Alert severity="info" sx={{ mb: 1 }}>
                Si la página no abre, el cliente está fuera de su red WiFi o cambió la IP de administración del equipo. También se puede
                preguntar la contraseña actual antes de cambiarla.
            </Alert>
            <Alert severity="warning">
                Al cambiar la contraseña se desconectan todos los equipos del cliente: confirmar antes con él y avisar que hay que reconectarlos.
            </Alert>
        </DialogContent>
        <DialogActions>
            <Button onClick={onClose} variant="contained">
                Entendido
            </Button>
        </DialogActions>
    </Dialog>
);
