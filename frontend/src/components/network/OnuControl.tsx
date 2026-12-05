import React, { useState } from 'react';
import {
  Box,
  Typography,
  Paper,
  TextField,
  Button,
  Chip,
  Alert,
  Stack,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import PowerSettingsNewIcon from '@mui/icons-material/PowerSettingsNew';
import { InstallationService } from '../../services/InstallationService';

interface OnuPortState {
  ponId: string;
  onuId: number;
  desc: string;
  sn: string;
  runningState: number;
  controlFlag: number;
  configState: number;
}

export const OnuControl: React.FC = () => {
  const [ponId, setPonId] = useState('0/0/3');
  const [onuId, setOnuId] = useState('3');
  const [onu, setOnu] = useState<OnuPortState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [confirmOff, setConfirmOff] = useState(false);

  const consultar = async () => {
    setBusy(true);
    setError('');
    setOk('');
    try {
      setOnu(await InstallationService.getOnuByPort(ponId.trim(), onuId.trim()));
    } catch (e: any) {
      setOnu(null);
      setError(e?.response?.data?.message || 'No se pudo consultar la OLT');
    } finally {
      setBusy(false);
    }
  };

  const cambiar = async (enable: boolean) => {
    setConfirmOff(false);
    setBusy(true);
    setError('');
    setOk('');
    try {
      const r = await InstallationService.toggleOnuByPort(ponId.trim(), onuId.trim(), enable);
      setOk(`${r.message}. La ONU tarda unos segundos en registrarse de nuevo.`);
      setOnu(await InstallationService.getOnuByPort(ponId.trim(), onuId.trim()));
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo cambiar el estado de la ONU');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, maxWidth: 900 }}>
      <Typography sx={{ fontFamily: '"Bricolage Grotesque", sans-serif', fontWeight: 700, fontSize: '1.5rem' }}>
        Control de ONU
      </Typography>
      <Typography sx={{ color: 'text.secondary', mb: 2 }}>
        Activa o desactiva una ONU directamente en la OLT, sin que exista como instalación en el CRM.
      </Typography>

      <Paper sx={{ p: 2.5, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
          <TextField
            label="PON"
            size="small"
            value={ponId}
            onChange={(e) => setPonId(e.target.value)}
            placeholder="0/0/3"
            sx={{ width: 140 }}
          />
          <TextField
            label="ONU"
            size="small"
            value={onuId}
            onChange={(e) => setOnuId(e.target.value)}
            placeholder="3"
            sx={{ width: 100 }}
          />
          <Button variant="outlined" startIcon={<SearchIcon />} onClick={consultar} disabled={busy}>
            Consultar
          </Button>
          {busy && <CircularProgress size={22} />}
        </Stack>
      </Paper>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {ok && <Alert severity="success" sx={{ mb: 2 }}>{ok}</Alert>}

      {onu && (
        <Paper sx={{ p: 2.5 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontWeight: 600 }}>{onu.desc || 'Sin descripción'}</Typography>
            <Chip
              size="small"
              label={onu.controlFlag === 1 ? 'Servicio activo' : 'Servicio desactivado'}
              color={onu.controlFlag === 1 ? 'success' : 'error'}
            />
            <Chip
              size="small"
              label={onu.runningState === 1 ? 'Online' : 'Offline'}
              color={onu.runningState === 1 ? 'success' : 'warning'}
              variant="outlined"
            />
          </Stack>

          <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary', mb: 2 }}>
            {onu.ponId}:{onu.onuId} · SN {onu.sn} · ConfigState {onu.configState}
          </Typography>

          <Stack direction="row" spacing={1.5}>
            <Button
              variant="contained"
              startIcon={<PowerSettingsNewIcon />}
              disabled={busy || onu.controlFlag === 1}
              onClick={() => cambiar(true)}
            >
              Activar
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<PowerSettingsNewIcon />}
              disabled={busy || onu.controlFlag === 0}
              onClick={() => setConfirmOff(true)}
            >
              Desactivar
            </Button>
          </Stack>
        </Paper>
      )}

      <Dialog open={confirmOff} onClose={() => setConfirmOff(false)}>
        <DialogTitle>Desactivar ONU {ponId}:{onuId}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Se corta el servicio de todos los equipos conectados a esta ONU hasta que la actives de nuevo. ¿Continuar?
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOff(false)}>Cancelar</Button>
          <Button color="error" variant="contained" onClick={() => cambiar(false)}>Desactivar</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
