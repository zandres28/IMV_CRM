import { Request, Response } from "express";
import { AppDataSource } from "../config/database";
import { AdditionalServiceType } from "../entities/AdditionalServiceType";

const repository = AppDataSource.getRepository(AdditionalServiceType);

export const AdditionalServiceTypeController = {
    getAll: async (_req: Request, res: Response) => {
        try {
            const types = await repository.find({ order: { name: 'ASC' } });
            res.json(types);
        } catch (error) {
            console.error(error);
            res.status(500).json({ message: "Error al obtener los servicios" });
        }
    },

    create: async (req: Request, res: Response) => {
        try {
            const name = (req.body.name || '').trim();
            if (!name) {
                return res.status(400).json({ message: "El nombre es obligatorio" });
            }
            const type = repository.create({ name, isActive: req.body.isActive ?? true });
            await repository.save(type);
            res.status(201).json(type);
        } catch (error: any) {
            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(400).json({ message: "El servicio ya existe" });
            }
            console.error(error);
            res.status(500).json({ message: "Error al crear el servicio" });
        }
    },

    update: async (req: Request, res: Response) => {
        try {
            const { id } = req.params;
            const type = await repository.findOneBy({ id: parseInt(id) });
            if (!type) {
                return res.status(404).json({ message: "Servicio no encontrado" });
            }
            if (req.body.name !== undefined) {
                const name = (req.body.name || '').trim();
                if (!name) {
                    return res.status(400).json({ message: "El nombre es obligatorio" });
                }
                type.name = name;
            }
            if (req.body.isActive !== undefined) {
                type.isActive = !!req.body.isActive;
            }
            await repository.save(type);
            res.json(type);
        } catch (error: any) {
            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(400).json({ message: "El servicio ya existe" });
            }
            console.error(error);
            res.status(500).json({ message: "Error al actualizar el servicio" });
        }
    },

    delete: async (req: Request, res: Response) => {
        try {
            const { id } = req.params;
            const type = await repository.findOneBy({ id: parseInt(id) });
            if (!type) {
                return res.status(404).json({ message: "Servicio no encontrado" });
            }
            await repository.remove(type);
            res.status(204).send();
        } catch (error) {
            console.error(error);
            res.status(500).json({ message: "Error al eliminar el servicio" });
        }
    }
};
