import axios from 'axios';

const API_URL = `${process.env.REACT_APP_API_URL || 'http://localhost:3001/api'}/additional-service-types`;

export interface AdditionalServiceType {
    id: number;
    name: string;
    isActive: boolean;
    created_at: string;
    updated_at: string;
}

export const AdditionalServiceTypeService = {
    getAll: async (): Promise<AdditionalServiceType[]> => {
        const response = await axios.get(API_URL);
        return response.data;
    },

    create: async (data: { name: string; isActive?: boolean }): Promise<AdditionalServiceType> => {
        const response = await axios.post(API_URL, data);
        return response.data;
    },

    update: async (id: number, data: { name?: string; isActive?: boolean }): Promise<AdditionalServiceType> => {
        const response = await axios.put(`${API_URL}/${id}`, data);
        return response.data;
    },

    delete: async (id: number): Promise<void> => {
        await axios.delete(`${API_URL}/${id}`);
    }
};
