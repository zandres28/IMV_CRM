export interface NetflixSlotClient {
    id: number;
    fullName: string;
    primaryPhone: string;
    status: string;
}

export interface NetflixSlot {
    id: number;
    slotIndex: number;
    profileName: string;
    pin: string;
    assignedAt: string | null;
    free: boolean;
    client: NetflixSlotClient | null;
    additionalService: { id: number; status: string; monthlyFee: number } | null;
}

export type StreamingPlatform = 'netflix' | 'prime_video';

export interface NetflixAccount {
    id: number;
    email: string;
    platform: StreamingPlatform;
    maxSlots: number;
    notes: string | null;
    paymentMethod: string | null;
    slots: NetflixSlot[];
    freeSlots: number;
    occupiedSlots: number;
    full: boolean;
}

export interface ClientNetflixSlot {
    id: number;
    profileName: string;
    pin: string;
    slotIndex: number;
    assignedAt: string | null;
    account: { id: number; email: string; notes: string | null; paymentMethod: string | null };
    additionalService: { id: number; status: string; monthlyFee: number } | null;
}

export interface ClientOption {
    id: number;
    fullName: string;
    primaryPhone: string;
}