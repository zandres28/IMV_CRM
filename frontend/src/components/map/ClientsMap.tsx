import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  Paper,
  Radio,
  Snackbar,
  Stack,
  Switch,
  TextField,
  Tooltip as MuiTooltip,
  Typography,
} from '@mui/material';
import {
  Close as CloseIcon,
  MyLocation as MyLocationIcon,
  Place as PlaceIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
  WhatsApp as WhatsAppIcon,
  DeleteOutline as DeleteOutlineIcon,
} from '@mui/icons-material';
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { tokens } from '../../theme';
import AuthService from '../../services/AuthService';
import {
  InstallationService,
  InstallationMapPoint,
  InstallationLocationSource,
  GeocodeSuggestion,
  MapFilters,
} from '../../services/InstallationService';

/** Centro por defecto: Cali, Valle del Cauca */
const DEFAULT_CENTER: [number, number] = [3.4516, -76.532];
const DEFAULT_ZOOM = 12;

const STATUS_META: Record<string, { label: string; color: string }> = {
  activo: { label: 'Activo', color: tokens.accent },
  suspendido: { label: 'Suspendido', color: tokens.warn },
  retirado: { label: 'Retirado', color: tokens.danger },
};

const AVAILABLE_COLOR = tokens.brand;
const LOCATION_SOURCE_LABEL: Record<string, string> = {
  manual: 'Ubicado a mano',
  geocoded: 'Geocodificado',
  geocoded_approx: 'Geocodificado aprox.',
  gps: 'GPS',
};

const PRECISION_LABEL: Record<GeocodeSuggestion['precision'], string> = {
  exacta: 'exacta',
  aproximada: 'aprox.',
  centro: 'solo ciudad',
};

/** Pin circular con los colores del sistema de diseño (evita los assets PNG de Leaflet). */
const pinIcon = (color: string, highlighted: boolean) =>
  L.divIcon({
    className: '',
    html: `<div style="width:${highlighted ? 22 : 16}px;height:${highlighted ? 22 : 16}px;border-radius:50%;
        background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(14,19,48,0.45);"></div>`,
    iconSize: [highlighted ? 22 : 16, highlighted ? 22 : 16],
    iconAnchor: [highlighted ? 11 : 8, highlighted ? 11 : 8],
  });

const tempIcon = (color: string) =>
  L.divIcon({
    className: '',
    html: `<div style="width:26px;height:26px;border-radius:50%;background:${color};border:3px solid #fff;
        box-shadow:0 2px 8px rgba(14,19,48,0.5);"></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });

const formatMoney = (value: number) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(value);

const formatDate = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Centra el mapa cuando cambia el punto seleccionado (depende de las coordenadas, no del arreglo). */
const Recenter: React.FC<{ center: [number, number] | null; zoom?: number }> = ({ center, zoom }) => {
  const map = useMap();
  const latitude = center?.[0];
  const longitude = center?.[1];
  useEffect(() => {
    if (latitude === undefined || longitude === undefined) return;
    map.setView([latitude, longitude], zoom ?? map.getZoom(), { animate: true });
  }, [latitude, longitude, zoom, map]);
  return null;
};

/** Corrige el tamaño del mapa cuando Leaflet se monta dentro de un diálogo. */
const InvalidateOnMount: React.FC = () => {
  const map = useMap();
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(timer);
  }, [map]);
  return null;
};

/** Coloca el pin temporal: clic en el mapa mientras se está ubicando el punto. */
const PlacementHandler: React.FC<{ enabled: boolean; onPlace: (lat: number, lng: number) => void }> = ({
  enabled,
  onPlace,
}) => {
  useMapEvents({
    click(event) {
      if (enabled) onPlace(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
};

interface MapPointDetailProps {
  point: InstallationMapPoint;
  canEdit: boolean;
  isReusableMode: boolean;
  onLocate: () => void;
  onOpenClient: () => void;
  onReload: () => void;
}

const MapPointDetail: React.FC<MapPointDetailProps> = ({
  point,
  canEdit,
  isReusableMode,
  onLocate,
  onOpenClient,
  onReload,
}) => {
  const [clearing, setClearing] = useState(false);
  const status = STATUS_META[point.serviceStatus] ?? { label: point.serviceStatus, color: tokens.muted };

  const handleClearLocation = async () => {
    setClearing(true);
    try {
      await InstallationService.updateLocation(point.installationId, { latitude: null, longitude: null });
      onReload();
    } finally {
      setClearing(false);
    }
  };

  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="h6" sx={{ fontWeight: 700, color: tokens.ink, display: 'block' }}>
        {point.clientName ?? 'Sin cliente'}
      </Typography>
      <Stack direction="row" spacing={0.75} sx={{ mt: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
        <Chip
          size="small"
          label={status.label}
          sx={{ bgcolor: `${status.color}22`, color: status.color, fontWeight: 600 }}
        />
        {isReusableMode && point.serviceStatus === 'retirado' && (
          <Chip
            size="small"
            label="Punto disponible"
            sx={{ bgcolor: `${AVAILABLE_COLOR}1F`, color: AVAILABLE_COLOR, fontWeight: 600 }}
          />
        )}
        {point.locationSource && (
          <Chip size="small" label={LOCATION_SOURCE_LABEL[point.locationSource] ?? point.locationSource} variant="outlined" />
        )}
      </Stack>

      <Stack spacing={0.5} sx={{ mt: 1.5 }}>
        <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
          <strong>Dirección:</strong> {point.address ?? '—'} {point.city ? `· ${point.city}` : ''}
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
          <strong>Plan:</strong> {point.planName ?? point.serviceType} · {point.speedMbps} Mbps ·{' '}
          {formatMoney(point.monthlyFee)}
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
          <strong>ONU:</strong> {point.onuSerialNumber ?? '—'} {point.napLabel ? `· NAP ${point.napLabel}` : ''}
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
          <strong>Puerto PON:</strong> {point.ponId ?? '—'} {point.onuId ? `/ ONU ${point.onuId}` : ''}
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
          <strong>Técnico:</strong> {point.technician || '—'}
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
          <strong>Instalación:</strong> {formatDate(point.installationDate)}
          {point.serviceStatus === 'retirado' && ` · Retiro: ${formatDate(point.retirementDate)}`}
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.muted }}>
          <strong>Coordenadas:</strong>{' '}
          {point.hasLocation ? `${point.latitude?.toFixed(6)}, ${point.longitude?.toFixed(6)}` : 'pendiente de ubicar'}
        </Typography>
      </Stack>

      <Divider sx={{ my: 1.5 }} />

      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
        {canEdit && (
          <Button size="small" variant="outlined" startIcon={<MyLocationIcon />} onClick={onLocate}>
            {point.hasLocation ? 'Corregir ubicación' : 'Ubicar en el mapa'}
          </Button>
        )}
        {point.clientId && (
          <Button size="small" variant="text" onClick={onOpenClient}>
            Ver ficha
          </Button>
        )}
        {point.phone && (
          <Button
            size="small"
            variant="text"
            startIcon={<WhatsAppIcon />}
            href={`https://wa.me/57${point.phone.replace(/\D/g, '').replace(/^57/, '')}`}
            target="_blank"
            rel="noopener"
          >
            WhatsApp
          </Button>
        )}
        {canEdit && point.hasLocation && (
          <MuiTooltip title="Quitar la ubicación de este punto">
            <Button
              size="small"
              color="error"
              variant="text"
              startIcon={<DeleteOutlineIcon />}
              disabled={clearing}
              onClick={handleClearLocation}
            >
              Quitar
            </Button>
          </MuiTooltip>
        )}
      </Stack>
    </Box>
  );
};

interface LocateDialogProps {
  point: InstallationMapPoint | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

/** Diálogo para ubicar el punto: sugerencias de dirección + pin manual arrastrable. */
const LocateDialog: React.FC<LocateDialogProps> = ({ point, open, onClose, onSaved }) => {
  const [address, setAddress] = useState('');
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [placement, setPlacement] = useState<{ latitude: number; longitude: number; source: InstallationLocationSource } | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !point) return;
    setAddress([point.address, point.city, 'Colombia'].filter(Boolean).join(', '));
    setSuggestions([]);
    setError(null);
    setPlacement(
      point.hasLocation && point.latitude !== null && point.longitude !== null
        ? { latitude: point.latitude, longitude: point.longitude, source: point.locationSource ?? 'manual' }
        : null
    );
  }, [open, point]);

  const handleGeocode = async () => {
    if (!point) return;
    setLoading(true);
    setError(null);
    try {
      const result = await InstallationService.geocodeLocation(point.installationId, address);
      setSuggestions(result.results);
      if (result.results.length === 0) {
        setError('No se encontraron coincidencias para esa dirección. Ubica el punto manualmente en el mapa.');
      }
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'No fue posible consultar el geocodificador');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!point || !placement) return;
    setSaving(true);
    try {
      await InstallationService.updateLocation(point.installationId, {
        latitude: placement.latitude,
        longitude: placement.longitude,
        locationSource: placement.source,
      });
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'No fue posible guardar la ubicación');
    } finally {
      setSaving(false);
    }
  };

  const center: [number, number] = placement
    ? [placement.latitude, placement.longitude]
    : point?.hasLocation && point.latitude !== null && point.longitude !== null
    ? [point.latitude, point.longitude]
    : DEFAULT_CENTER;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
        <Box>
          <Typography variant="h6" sx={{ fontWeight: 700, color: tokens.ink }}>
            Ubicar punto en el mapa
          </Typography>
          <Typography variant="body2" sx={{ color: tokens.muted }}>
            {point?.clientName ?? ''} — haz clic o arrastra el pin para dejarlo exactamente en la casa del cliente.
          </Typography>
        </Box>
        <IconButton onClick={onClose} size="small">
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers>
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <TextField
            size="small"
            fullWidth
            label="Dirección a buscar"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            helperText="Puedes ajustarla (barrio, referencia) y volver a buscar si la sugerencia no acierta."
          />
          <Button
            variant="outlined"
            startIcon={loading ? <CircularProgress size={16} /> : <SearchIcon />}
            disabled={loading || !address}
            onClick={handleGeocode}
            sx={{ alignSelf: 'flex-start', mt: 0.5, flexShrink: 0 }}
          >
            Buscar
          </Button>
        </Stack>

        {error && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {suggestions.length > 0 && (
          <Paper variant="outlined" sx={{ mb: 2, maxHeight: 168, overflowY: 'auto' }}>
            <List dense disablePadding>
              {suggestions.map((suggestion, index) => (
                <ListItemButton
                  key={`${suggestion.latitude}-${suggestion.longitude}-${index}`}
                  selected={
                    placement?.latitude === suggestion.latitude && placement?.longitude === suggestion.longitude
                  }
                  onClick={() =>
                    setPlacement({
                      latitude: suggestion.latitude,
                      longitude: suggestion.longitude,
                      source: suggestion.precision === 'exacta' ? 'geocoded' : 'geocoded_approx',
                    })
                  }
                >
                  <Radio
                    size="small"
                    checked={
                      placement?.latitude === suggestion.latitude && placement?.longitude === suggestion.longitude
                    }
                  />
                  <Typography variant="body2" sx={{ color: tokens.inkSoft, flex: 1 }}>
                    {suggestion.label}
                  </Typography>
                  <Chip
                    size="small"
                    variant="outlined"
                    label={PRECISION_LABEL[suggestion.precision]}
                    sx={{
                      ml: 1,
                      color: suggestion.precision === 'exacta' ? tokens.accent : tokens.warn,
                      borderColor: 'currentColor',
                    }}
                  />
                </ListItemButton>
              ))}
            </List>
          </Paper>
        )}

        <Box sx={{ height: 380, borderRadius: 2, overflow: 'hidden', border: `1px solid ${tokens.border}` }}>
          <MapContainer
            center={center}
            zoom={placement || point?.hasLocation ? 16 : DEFAULT_ZOOM}
            style={{ height: '100%', width: '100%' }}
          >
            <InvalidateOnMount />
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <PlacementHandler
              enabled
              onPlace={(latitude, longitude) => setPlacement({ latitude, longitude, source: 'manual' })}
            />
            <Recenter center={placement ? [placement.latitude, placement.longitude] : null} />
            {placement && (
              <Marker
                position={[placement.latitude, placement.longitude]}
                icon={tempIcon(placement.source === 'manual' ? tokens.brand : tokens.info)}
                draggable
                eventHandlers={{
                  dragend: (event) => {
                    const { lat, lng } = (event.target as L.Marker).getLatLng();
                    setPlacement({ latitude: lat, longitude: lng, source: 'manual' });
                  },
                }}
              />
            )}
            {suggestions.map((suggestion, index) => (
              <Marker
                key={`sug-${index}`}
                position={[suggestion.latitude, suggestion.longitude]}
                icon={pinIcon(tokens.info, false)}
              />
            ))}
          </MapContainer>
        </Box>

        <Typography variant="body2" sx={{ mt: 1, color: tokens.muted }}>
          {placement
            ? `Pin en ${placement.latitude.toFixed(6)}, ${placement.longitude.toFixed(6)} · origen: ${
                LOCATION_SOURCE_LABEL[placement.source]
              }`
            : 'Aún no hay pin: haz clic en el mapa o elige una sugerencia.'}
        </Typography>
      </DialogContent>

      <DialogActions>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="contained" disabled={!placement || saving} onClick={handleSave}>
          Guardar ubicación
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export const ClientsMap: React.FC = () => {
  const navigate = useNavigate();
  const canEdit = useMemo(() => {
    try {
      return AuthService.hasPermission('installations.edit');
    } catch {
      return false;
    }
  }, []);

  const [points, setPoints] = useState<InstallationMapPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [statuses, setStatuses] = useState<Array<'activo' | 'suspendido' | 'retirado'>>([]);
  const [reusableMode, setReusableMode] = useState(false);
  const [onlyLocated, setOnlyLocated] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [locateTarget, setLocateTarget] = useState<InstallationMapPoint | null>(null);

  const loadPoints = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filters: MapFilters = {
        status: statuses,
        reusable: reusableMode,
        withLocation: onlyLocated ? 'true' : 'all',
      };
      const data = await InstallationService.getMapPoints(filters);
      setPoints(data);
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'No fue posible cargar los puntos del mapa');
    } finally {
      setLoading(false);
    }
  }, [statuses, reusableMode, onlyLocated]);

  useEffect(() => {
    loadPoints();
  }, [loadPoints]);

  const locatedPoints = useMemo(() => points.filter((point) => point.hasLocation), [points]);

  const filteredPoints = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return points;
    return points.filter((point) =>
      [point.clientName, point.address, point.napLabel, point.onuSerialNumber, point.ipAddress]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term))
    );
  }, [points, search]);

  const selected = useMemo(
    () => filteredPoints.find((point) => point.installationId === selectedId) ?? null,
    [filteredPoints, selectedId]
  );

  const markerColor = useCallback(
    (point: InstallationMapPoint) =>
      reusableMode ? AVAILABLE_COLOR : STATUS_META[point.serviceStatus]?.color ?? tokens.muted,
    [reusableMode]
  );

  const counters = useMemo(
    () => ({
      total: filteredPoints.length,
      activos: filteredPoints.filter((p) => p.serviceStatus === 'activo').length,
      suspendidos: filteredPoints.filter((p) => p.serviceStatus === 'suspendido').length,
      retirados: filteredPoints.filter((p) => p.serviceStatus === 'retirado').length,
      sinUbicar: filteredPoints.filter((p) => !p.hasLocation).length,
    }),
    [filteredPoints]
  );

  const toggleStatus = (status: 'activo' | 'suspendido' | 'retirado') => {
    setStatuses((prev) => (prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]));
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, height: '100%', display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box>
        <Typography variant="h5" sx={{ fontWeight: 700, color: tokens.ink }}>
          Mapa de clientes
        </Typography>
        <Typography variant="body2" sx={{ color: tokens.muted }}>
          Ubicación de los puntos instalados para organizar el trabajo de los técnicos y detectar los puntos que
          quedaron libres tras un retiro.
        </Typography>
      </Box>

      <Paper sx={{ p: 2 }}>
        <Stack direction="row" spacing={2} sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
          <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', gap: 0.5 }}>
            {(Object.keys(STATUS_META) as Array<'activo' | 'suspendido' | 'retirado'>).map((status) => (
              <Chip
                key={status}
                label={STATUS_META[status].label}
                onClick={() => toggleStatus(status)}
                sx={{
                  fontWeight: 600,
                  bgcolor: statuses.includes(status) ? `${STATUS_META[status].color}26` : 'transparent',
                  color: statuses.includes(status) ? STATUS_META[status].color : tokens.muted,
                  border: `1px solid ${statuses.includes(status) ? STATUS_META[status].color : tokens.border}`,
                }}
              />
            ))}
          </Stack>

          <FormControlLabel
            control={<Switch checked={reusableMode} onChange={(e) => setReusableMode(e.target.checked)} size="small" />}
            label={<Typography variant="body2">Solo puntos disponibles (retirados)</Typography>}
          />

          <FormControlLabel
            control={<Switch checked={onlyLocated} onChange={(e) => setOnlyLocated(e.target.checked)} size="small" />}
            label={<Typography variant="body2">Solo puntos ubicados</Typography>}
          />

          <TextField
            size="small"
            placeholder="Buscar por cliente, dirección, NAP o serial"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            sx={{ minWidth: 260, flex: 1 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
          />

          <Button
            variant="outlined"
            startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />}
            onClick={loadPoints}
            disabled={loading}
          >
            Actualizar
          </Button>
        </Stack>

        <Stack direction="row" spacing={2} sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="body2" sx={{ color: tokens.muted }}>
            {counters.total} {counters.total === 1 ? 'punto' : 'puntos'} · {counters.activos}{' '}
            {counters.activos === 1 ? 'activo' : 'activos'} · {counters.suspendidos}{' '}
            {counters.suspendidos === 1 ? 'suspendido' : 'suspendidos'} · {counters.retirados}{' '}
            {counters.retirados === 1 ? 'retirado' : 'retirados'}
            {counters.sinUbicar > 0 && ` · ${counters.sinUbicar} sin ubicar`}
          </Typography>
        </Stack>
      </Paper>

      {error && <Alert severity="error">{error}</Alert>}

      <Box sx={{ display: 'flex', gap: 2, flex: 1, minHeight: 0, flexDirection: { xs: 'column', lg: 'row' } }}>
        <Paper
          sx={{
            width: { xs: '100%', lg: 340 },
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            maxHeight: { xs: 380, lg: 'none' },
          }}
        >
          <Box sx={{ px: 2, py: 1.5, borderBottom: `1px solid ${tokens.border}` }}>
            <Typography variant="overline" sx={{ color: tokens.muted, letterSpacing: '0.12em' }}>
              Puntos ({filteredPoints.length})
            </Typography>
          </Box>
          <List dense sx={{ overflowY: 'auto', flex: 1 }}>
            {filteredPoints.map((point) => (
              <ListItemButton
                key={point.installationId}
                selected={point.installationId === selectedId}
                onClick={() => setSelectedId(point.installationId)}
                sx={{ alignItems: 'flex-start', gap: 1, py: 1.25 }}
              >
                <PlaceIcon
                  sx={{
                    fontSize: 16,
                    mt: 0.25,
                    color: point.hasLocation ? markerColor(point) : tokens.muted,
                  }}
                />
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: tokens.ink }} noWrap>
                    {point.clientName ?? 'Sin cliente'}
                  </Typography>
                  <Typography variant="body2" sx={{ color: tokens.muted, fontSize: '0.78rem' }} noWrap>
                    {point.address ?? '—'}
                  </Typography>
                  <Stack direction="row" spacing={0.5} sx={{ mt: 0.25, gap: 0.5, flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ color: STATUS_META[point.serviceStatus]?.color, fontSize: '0.72rem', fontWeight: 600 }}>
                      {STATUS_META[point.serviceStatus]?.label ?? point.serviceStatus}
                    </Typography>
                    {point.napLabel && (
                      <Typography variant="body2" sx={{ color: tokens.muted, fontSize: '0.72rem' }}>
                        · NAP {point.napLabel}
                      </Typography>
                    )}
                    {!point.hasLocation && (
                      <Typography variant="body2" sx={{ color: tokens.info, fontSize: '0.72rem' }}>
                        · sin ubicar
                      </Typography>
                    )}
                  </Stack>
                </Box>
              </ListItemButton>
            ))}
            {!loading && filteredPoints.length === 0 && (
              <Box sx={{ p: 2 }}>
                <Typography variant="body2" sx={{ color: tokens.muted }}>
                  {reusableMode
                    ? 'Aún no hay puntos retirados con ubicación registrada.'
                    : 'No hay puntos que coincidan con los filtros.'}
                </Typography>
              </Box>
            )}
          </List>
        </Paper>

        <Paper sx={{ flex: 1, minHeight: 420, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <Box sx={{ height: '100%', minHeight: 420, position: 'relative' }}>
            <MapContainer
              center={DEFAULT_CENTER}
              zoom={DEFAULT_ZOOM}
              style={{ height: '100%', width: '100%', minHeight: 420 }}
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <Recenter
                center={selected?.hasLocation ? [selected.latitude!, selected.longitude!] : null}
                zoom={16}
              />
              {locatedPoints.map((point) => (
                <Marker
                  key={point.installationId}
                  position={[point.latitude!, point.longitude!]}
                  icon={pinIcon(markerColor(point), point.installationId === selectedId)}
                  eventHandlers={{ click: () => setSelectedId(point.installationId) }}
                />
              ))}
            </MapContainer>

            <Paper
              elevation={0}
              sx={{
                position: 'absolute',
                bottom: 12,
                left: 12,
                zIndex: 500,
                p: 1.25,
                border: `1px solid ${tokens.border}`,
              }}
            >
              <Typography variant="overline" sx={{ color: tokens.muted, display: 'block', mb: 0.5, letterSpacing: '0.12em' }}>
                {reusableMode ? 'Punto disponible' : 'Estado del servicio'}
              </Typography>
              <Stack spacing={0.5}>
                {reusableMode ? (
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                    <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: AVAILABLE_COLOR }} />
                    <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
                      Retirado y reutilizable
                    </Typography>
                  </Stack>
                ) : (
                  Object.entries(STATUS_META).map(([key, meta]) => (
                    <Stack key={key} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                      <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: meta.color }} />
                      <Typography variant="body2" sx={{ color: tokens.inkSoft }}>
                        {meta.label}
                      </Typography>
                    </Stack>
                  ))
                )}
              </Stack>
            </Paper>
          </Box>
        </Paper>

        {selected && (
          <Paper sx={{ width: { xs: '100%', lg: 360 }, flexShrink: 0, maxHeight: { xs: 'none', lg: 'none' }, overflowY: 'auto' }}>
            <MapPointDetail
              point={selected}
              canEdit={canEdit}
              isReusableMode={reusableMode}
              onLocate={() => setLocateTarget(selected)}
              onOpenClient={() => selected.clientId && navigate(`/clients/${selected.clientId}`)}
              onReload={loadPoints}
            />
          </Paper>
        )}
      </Box>

      <LocateDialog
        point={locateTarget}
        open={!!locateTarget}
        onClose={() => setLocateTarget(null)}
        onSaved={() => {
          setToast('Ubicación guardada');
          loadPoints();
        }}
      />

      <Snackbar
        open={!!toast}
        autoHideDuration={3000}
        onClose={() => setToast(null)}
        message={toast ?? ''}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Box>
  );
};

export default ClientsMap;
