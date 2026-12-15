import axios from 'axios';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';

export interface Installation {
    id: number;
    client?: {
        id: number;
    };
    clientId?: number;
    servicePlanId?: number;
    servicePlan?: {
        id: number;
        name: string;
        speedMbps: number;
        monthlyFee: number;
    };
    serviceType: string;
    speedMbps: number;
    routerModel?: string;
    onuSerialNumber?: string;
    ponId?: string;
    onuId?: string;
    napLabel?: string;
    ipAddress?: string;
    technician: string;
    notes?: string;
    monthlyFee: number;
    installationFee?: number;
    serviceStatus: 'activo' | 'suspendido' | 'retirado';
    installationDate: string;
    retirementDate?: string;
    suspendedAt?: string | null;
    serviceSuspensions?: ServiceSuspension[];
    scheduledTimeSlot?: string;
    isActive: boolean;
    isDeleted?: boolean;
    deletedAt?: string | null;
    speedHistory?: SpeedHistory[];
}

export interface ServiceSuspension {
    id: number;
    type: 'pausa' | 'falta_pago';
    startDate: string;
    endDate?: string | null;
    notes?: string | null;
}

export interface SpeedHistory {
    id: number;
    previousSpeed: number;
    newSpeed: number;
    reason?: string;
    changeDate: string;
}

/** Punto del mapa: instalación georreferenciada (o pendiente de ubicar). */
export interface InstallationMapPoint {
    installationId: number;
    clientId: number | null;
    clientName: string | null;
    identificationNumber: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    sucursal: string | null;
    serviceStatus: 'activo' | 'suspendido' | 'retirado';
    latitude: number | null;
    longitude: number | null;
    hasLocation: boolean;
    locationSource: InstallationLocationSource | null;
    locationUpdatedAt: string | null;
    serviceType: string;
    speedMbps: number;
    monthlyFee: number;
    planName: string | null;
    onuSerialNumber: string | null;
    napLabel: string | null;
    ponId: string | null;
    onuId: string | null;
    ipAddress: string | null;
    technician: string;
    scheduledTimeSlot: string | null;
    installationDate: string;
    retirementDate: string | null;
}

export interface MapFilters {
    /** Vacío = todos los estados */
    status?: Array<'activo' | 'suspendido' | 'retirado'>;
    city?: string;
    sucursal?: string;
    technician?: string;
    /** Solo puntos libres (instalaciones retiradas que se pueden reutilizar) */
    reusable?: boolean;
    /** 'true' (default) solo puntos con coordenada · 'all' incluye los pendientes de ubicar */
    withLocation?: 'true' | 'all';
    q?: string;
}

export type InstallationLocationSource = 'manual' | 'geocoded' | 'geocoded_approx' | 'gps';

export interface GeocodeSuggestion {
    label: string;
    latitude: number;
    longitude: number;
    /** exacta = calle + cruce + placa · aproximada = centro de vía/manzana · centro = solo ciudad/barrio */
    precision: 'exacta' | 'aproximada' | 'centro';
    provider: 'google' | 'nominatim';
    /** Barrio o comuna reportado por el proveedor */
    district: string | null;
}

export const InstallationService = {
    create: async (installation: Partial<Installation>) => {
        const response = await axios.post(`${API_URL}/installations`, installation);
        return response.data;
    },

    getByClient: async (clientId: number, opts?: { includeDeleted?: boolean }): Promise<Installation[]> => {
        const includeDeleted = opts?.includeDeleted ? 'true' : 'false';
        const response = await axios.get(`${API_URL}/installations/client/${clientId}?includeDeleted=${includeDeleted}`);
        return response.data;
    },

    update: async (id: number, installation: Partial<Installation>) => {
        const response = await axios.put(`${API_URL}/installations/${id}`, installation);
        return response.data;
    },

    getScheduled: async (from?: string, to?: string): Promise<Installation[]> => {
        const params = new URLSearchParams();
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const response = await axios.get(`${API_URL}/installations/scheduled?${params.toString()}`);
        return response.data;
    },

    getSpeedHistory: async (installationId: number) => {
        const response = await axios.get(`${API_URL}/installations/${installationId}/speed-history`);
        return response.data;
    },

    changeStatus: async (id: number, serviceStatus: 'activo' | 'suspendido' | 'retirado') => {
        const response = await axios.patch(`${API_URL}/installations/${id}/status`, { serviceStatus });
        return response.data;
    },

    delete: async (id: number) => {
        const response = await axios.delete(`${API_URL}/installations/${id}`);
        return response.data;
    },

    restore: async (id: number) => {
        const response = await axios.patch(`${API_URL}/installations/${id}/restore`);
        return response.data;
    },

    rebootOnu: async (id: number) => {
        const response = await axios.post(`${API_URL}/installations/${id}/reboot`);
        return response.data;
    },

    toggleOltService: async (id: number, action: 'enable' | 'disable') => {
        const response = await axios.post(`${API_URL}/installations/${id}/olt-service`, { action });
        return response.data;
    },

    pause: async (id: number, until?: string, notes?: string) => {
        const response = await axios.post(`${API_URL}/installations/${id}/pause`, { until: until || null, notes });
        return response.data;
    },

    resume: async (id: number) => {
        const response = await axios.post(`${API_URL}/installations/${id}/resume`);
        return response.data;
    },

    searchByOnuSerial: async (serial: string): Promise<Installation> => {
        const response = await axios.get(`${API_URL}/installations/search/onu/${encodeURIComponent(serial)}`);
        return response.data;
    },

    getOnuStatus: async (id: number, force = false): Promise<{ onlineStatus: string; isOnline: boolean }> => {
        const response = await axios.get(`${API_URL}/installations/${id}/onu-status`, {
            params: { force }
        });
        return response.data;
    },

    // Sincroniza la ONU con la OLT: renombra la descripción con el nombre
    // del cliente y completa ponId/onuId en el CRM (búsqueda por SN)
    syncOlt: async (id: number): Promise<{
        message: string;
        data: {
            installationId: number;
            clientId?: number;
            clientName: string;
            sn: string;
            ponId: string;
            onuId: string;
            previousDesc: string;
            newDesc: string;
            renamed: boolean;
            updatedFields: string[];
            online: boolean;
            controlFlag: number;
        };
    }> => {
        const response = await axios.post(`${API_URL}/installations/${id}/sync-olt`);
        return response.data;
    },

    // Enlaza en lote las ONU ya escaneadas que aparecen registradas en la OLT
    syncPendingOnus: async (): Promise<{ checked: number; matched: number; renamed: number }> => {
        const response = await axios.post(`${API_URL}/installations/sync-pending`);
        return response.data;
    },

    // --- Mapa de puntos de instalación ---

    getMapPoints: async (filters: MapFilters = {}): Promise<InstallationMapPoint[]> => {
        const params = new URLSearchParams();
        if (filters.status && filters.status.length > 0) params.set('status', filters.status.join(','));
        if (filters.city) params.set('city', filters.city);
        if (filters.sucursal) params.set('sucursal', filters.sucursal);
        if (filters.technician) params.set('technician', filters.technician);
        if (filters.reusable) params.set('reusable', 'true');
        if (filters.withLocation) params.set('withLocation', filters.withLocation);
        if (filters.q) params.set('q', filters.q);
        const response = await axios.get(`${API_URL}/installations/map?${params.toString()}`);
        return response.data;
    },

    // Ubica (o borra, enviando null/null) la posición del punto en el mapa
    updateLocation: async (
        id: number,
        location: { latitude: number | null; longitude: number | null; locationSource?: InstallationLocationSource }
    ): Promise<{ message: string; latitude: number | null; longitude: number | null }> => {
        const response = await axios.patch(`${API_URL}/installations/${id}/location`, location);
        return response.data;
    },

    // Sugerencias de coordenadas a partir de la dirección del cliente (no guarda nada)
    geocodeLocation: async (
        id: number,
        address?: string
    ): Promise<{ address: string; provider: string; results: GeocodeSuggestion[] }> => {
        const response = await axios.post(`${API_URL}/installations/${id}/geocode`, address ? { address } : {});
        return response.data;
    },

    checkOltHealth: async (): Promise<{ status: string; details: string; host: string; port: string; timestamp: string }> => {
        const response = await axios.get(`${API_URL}/olt/health-check`);
        return response.data;
    },

    // Batch: estado de todas las ONUs en una sola llamada
    getAllOnuStatus: async (): Promise<Record<string, { state: string | null; ponId: string; onuId: number; runningState: number; controlFlag: number }>> => {
        const response = await axios.get(`${API_URL}/olt/all-onu-status`);
        return response.data.data;
    },

    // Control de una ONU por puerto, sin que exista como instalación en el CRM
    getOnuByPort: async (ponId: string, onuId: string): Promise<{ ponId: string; onuId: number; desc: string; sn: string; runningState: number; controlFlag: number; configState: number }> => {
        const response = await axios.get(`${API_URL}/olt/onu`, { params: { ponId, onuId } });
        return response.data.data;
    },

    toggleOnuByPort: async (ponId: string, onuId: string, enable: boolean): Promise<{ message: string }> => {
        const response = await axios.post(`${API_URL}/olt/onu/toggle`, { ponId, onuId, enable });
        return response.data;
    }
};