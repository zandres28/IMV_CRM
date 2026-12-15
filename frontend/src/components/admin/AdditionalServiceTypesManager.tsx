import React, { useState, useEffect } from 'react';
import {
    Box,
    Paper,
    Typography,
    Button,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    IconButton,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    TextField,
    Switch,
    Alert,
    Tooltip
} from '@mui/material';
import { Add as AddIcon, Edit as EditIcon, Delete as DeleteIcon } from '@mui/icons-material';
import { AdditionalServiceTypeService, AdditionalServiceType } from '../../services/AdditionalServiceTypeService';

export const AdditionalServiceTypesManager: React.FC = () => {
    const [types, setTypes] = useState<AdditionalServiceType[]>([]);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<AdditionalServiceType | null>(null);
    const [name, setName] = useState('');
    const [isActive, setIsActive] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        loadTypes();
    }, []);

    const loadTypes = async () => {
        try {
            const data = await AdditionalServiceTypeService.getAll();
            setTypes(data);
        } catch (error) {
            console.error('Error loading service types', error);
        }
    };

    const openCreate = () => {
        setEditing(null);
        setName('');
        setIsActive(true);
        setError(null);
        setDialogOpen(true);
    };

    const openEdit = (type: AdditionalServiceType) => {
        setEditing(type);
        setName(type.name);
        setIsActive(type.isActive);
        setError(null);
        setDialogOpen(true);
    };

    const handleSave = async () => {
        try {
            if (editing) {
                await AdditionalServiceTypeService.update(editing.id, { name, isActive });
            } else {
                await AdditionalServiceTypeService.create({ name, isActive });
            }
            setDialogOpen(false);
            loadTypes();
        } catch (err: any) {
            setError(err.response?.data?.message || 'Error al guardar el servicio');
        }
    };

    const handleToggle = async (type: AdditionalServiceType) => {
        try {
            await AdditionalServiceTypeService.update(type.id, { isActive: !type.isActive });
            loadTypes();
        } catch (err: any) {
            alert(err.response?.data?.message || 'Error al actualizar');
        }
    };

    const handleDelete = async (id: number) => {
        if (window.confirm('¿Estás seguro de eliminar este servicio?')) {
            try {
                await AdditionalServiceTypeService.delete(id);
                loadTypes();
            } catch (err: any) {
                alert(err.response?.data?.message || 'Error al eliminar');
            }
        }
    };

    return (
        <Box maxWidth="800px" mx="auto" p={3}>
            <Typography variant="h5" gutterBottom>Servicios Adicionales</Typography>

            <Box mb={2}>
                <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
                    Nuevo Servicio
                </Button>
            </Box>

            <TableContainer component={Paper}>
                <Table size="small">
                    <TableHead>
                        <TableRow>
                            <TableCell>Nombre</TableCell>
                            <TableCell align="center">Activo</TableCell>
                            <TableCell align="right">Acciones</TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {types.map((type) => (
                            <TableRow key={type.id}>
                                <TableCell>{type.name}</TableCell>
                                <TableCell align="center">
                                    <Switch checked={type.isActive} onChange={() => handleToggle(type)} size="small" />
                                </TableCell>
                                <TableCell align="right">
                                    <Tooltip title="Editar">
                                        <IconButton size="small" onClick={() => openEdit(type)}>
                                            <EditIcon fontSize="small" />
                                        </IconButton>
                                    </Tooltip>
                                    <Tooltip title="Eliminar">
                                        <IconButton size="small" color="error" onClick={() => handleDelete(type.id)}>
                                            <DeleteIcon fontSize="small" />
                                        </IconButton>
                                    </Tooltip>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </TableContainer>

            <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} fullWidth maxWidth="xs">
                <DialogTitle>{editing ? 'Editar Servicio' : 'Nuevo Servicio'}</DialogTitle>
                <DialogContent>
                    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                    <TextField
                        autoFocus
                        margin="dense"
                        label="Nombre"
                        fullWidth
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setDialogOpen(false)}>Cancelar</Button>
                    <Button onClick={handleSave} variant="contained">Guardar</Button>
                </DialogActions>
            </Dialog>
        </Box>
    );
};
