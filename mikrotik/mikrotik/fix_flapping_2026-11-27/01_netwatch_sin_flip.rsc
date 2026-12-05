# Fase 1 - netwatch deja de mover rutas (solo alarma/log)
# El failover queda en manos de check-gateway=ping, que ya esta en los Default WANx
# y marca la ruta inactive sola cuando cae el enlace/CPE (sin editar estado ni pelear con el conntrack).

/tool netwatch set [find host="1.1.1.1"] up-script="" down-script="" comment="Probe CLARO_1 (WAN2) - solo alarma"
/tool netwatch set [find host="9.9.9.9"] up-script="" down-script="" comment="Probe CLARO_2 (WAN3) - solo alarma"
/tool netwatch set [find host="1.0.0.1"] up-script="" down-script="" comment="Probe MOVISTAR (WAN1) - solo alarma"
# El probe del gateway de CLARO_1 conserva WAN2-link-up/down: solo escriben log.

# Si un WANx-down anterior dejo la ruta primaria deshabilitada, se restaura.
# (No se toca "Default WAN1": Movistar fue deshabilitada a mano por el operador.)
/ip route enable [find comment="Default WAN2 CLARO1"]
/ip route enable [find comment="Default WAN3 CLARO2"]

:delay 5s
:put "=== NETWATCH ==="
/tool netwatch print
:put "=== RUTAS PRIMARIAS ==="
/ip route print where comment~"Default WAN"
