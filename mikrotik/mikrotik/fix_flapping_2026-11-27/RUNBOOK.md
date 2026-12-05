# Fix flapping WAN — 2026-11-27

## Causa raíz (evidencia medida 21:40–21:55)

1. **`11-WAN2` (CLARO_1) pierde el enlace físico.** Log: 4 `link down`/`link up` entre 21:27:39 y 21:28:36 (1G full duplex cada vez, o sea L1 real, no renegociación). `link-downs` acumulado 148. Con el enlace arriba: 100/100 al gateway (0,35 ms) y 100/100 a 1.1.1.1 (58,9 ms).
2. **Doble control sobre la misma ruta.** Los `Default WANx` ya tienen `check-gateway=ping`, que los pone `inactive` solos cuando el enlace/CPE cae. Encima, netwatch lanzaba `WANx-down`, que **deshabilitaba** la ruta. Resultado: dos mecanismos peleándose, 8 eventos por flap.
3. **Amplificador del daño al cliente.** Al deshabilitar/reactivar la ruta primaria, la mitad de las conexiones (PCC 50/50) cambia de WAN a mitad de sesión; el conntrack conserva el NAT de la WAN vieja y el TCP queda muerto hasta expirar.

Descartado: no es saturación (CPU 0 %, 15,3 GiB libres), no es ICMP rate-limit de 1.1.1.1/9.9.9.9 (los "100 % loss" coinciden con los `link down`), y el `host unreachable` desde `192.168.40.2` era artefacto de `ping interface=` (ARP on-link del destino, no del gateway).

## Aplicado 2026-11-28 06:36

Fases 0 y 1 ejecutadas. Backup en flash: `pre-flappingfix-20261128.backup` / `.rsc`. Netwatch quedó sin `up-script`/`down-script` en los 3 probes; `Default WAN2 CLARO1` y `Default WAN3 CLARO2` activas, ambos gateways 10/10 y los probes 10/10. Último evento de script destructivo: 06:34:31 (antes del cambio).

Dato nuevo: `11-WAN2` estuvo con **el enlace caído de 03:00:19 a 06:33:39** (3 h 33 min) tras el corte del enchufe de las 03:30. No fue un reinicio de 30 s: el CPE quedó sin enlace hasta que alguien lo restableció a las 06:33.

## Pruebas de failover (2026-11-28 06:40–06:48)

| Prueba | Acción | Resultado |
|---|---|---|
| T1 | `Default WAN1` habilitada (Movistar) | `As` d1; gw 0,4 ms, 1.0.0.1 13,7 ms, 0 % pérdida |
| T2 | `11-WAN2` (CLARO_1) baja 44 s | `Default WAN2 CLARO1` → `Is` sola, CLARO_1 a 0 bps, CLARO_2 absorbe 19,1 Mbps; al volver, primaria `As` y tráfico repartido de nuevo. Sin eventos de script |
| T3 | `10-WAN3` (CLARO_2) baja 44 s | `Default WAN3 CLARO2` → `Is`, `Backup_WAN3_via_CLARO1` d2 activa, CLARO_1 absorbe 65,3 Mbps; recuperación limpia |
| T4 | 4 rutas Claro deshabilitadas 35 s (ambas Claro caídas) | `to_WAN2` y `to_WAN3` resuelven por `Backup ... via MOVISTAR` d3; **61,4 Mbps de clientes salieron por Movistar con 0 drops**; 8.8.8.8 10,9 ms. Restaurado a Claro |

Conclusión: el failover funciona **sin scripts**, solo con `check-gateway=ping` + resolución del gateway. Netwatch ya no interviene en el ruteo.

Gotcha de sintaxis: los nombres de interfaz que empiezan por dígito **no** se pueden pasar sueltos (`/interface ethernet disable 11-WAN2` → `expected end of command (line 1 column 31)`). Usar `[find name="11-WAN2"]`.

## Fases

| Fase | Archivo | Qué hace | Riesgo |
|---|---|---|---|
| 0 | `00_backup.rsc` | `.backup` + `.rsc` con secretos en flash | nulo |
| 1 | `01_netwatch_sin_flip.rsc` | Quita `up-script`/`down-script` de los 3 probes (quedan solo alarma/log) y re-habilita las rutas primarias si un script las dejó `X` | bajo, reversible |
| 2 | `02_validacion.rsc` | Netwatch, rutas, pings a gateways, tráfico, connmarks, log | nulo |
| — | `99_rollback.rsc` | Recrea los scripts `WANx-down/up` y los vuelve a enganchar | bajo |

Ejecutar con plink `-m` (los `find comment="..."` necesitan las comillas):

```
& 'C:\Program Files\PuTTY\plink.exe' -batch -hostkey 'ssh-rsa 2048 SHA256:xHR9VAY1bfITBTvkucySm9Qdz5omAwcNqHJ5c1XjFHg' -ssh -pw '<MIKROTIK_PASSWORD>' 'admin@192.168.1.94' -m 'mikrotik\mikrotik\fix_flapping_2026-11-27\00_backup.rsc'
```

## Trabajo físico (esto es la cura, no el router)

- Reemplazar el **patch cord** de `ether11` y mover el CPE de CLARO_1 a un puerto libre (`ether3`, `ether6`, `ether7`, `ether8`, `ether9` están sin uso). Si con otro cable/puerto sigue flapeando, es el CPE o su fuente.
- Mientras no se cambie: cada flap de CLARO_1 seguirá cortando las sesiones que estén marcadas a esa WAN (~50 % de los clientes) durante los segundos que dure.

## Decisiones abiertas

1. **`12-WAN1-BACKUP` (Movistar)**: deshabilitada a mano desde 21:31:36. Sin ella, si caen ambas Claro no queda ruta. ¿Se reactiva?
2. **Cuarentena de CLARO_1** (opcional, hasta cambiar el cable): deshabilitar `PCC CLARO1 3/2 33pct` y poner `PCC CLARO2 3/1 33pct` en `2/0` → 100 % del tráfico por CLARO_2. Se pierde el balanceo, no hay cortes por flaps.
3. **Rutas recursivas**: NO se incluyen. Servían para detectar caída *silenciosa* del proveedor, pero el modo de falla medido es pérdida de enlace, que `check-gateway=ping` ya cubre. Si más adelante aparece una caída silenciosa (CPE arriba, upstream muerto), se agrega entonces.

## Rollback completo

`99_rollback.rsc` restaura el comportamiento anterior. Si además hay que volver el router al estado exacto previo:

```
/system backup load name=pre-flappingfix-20261128
```
