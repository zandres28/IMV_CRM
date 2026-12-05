# Rollback - restaura el comportamiento previo (netwatch moviendo rutas)
/system script set [find name="WAN2-down"] source=":if ([/ping 1.1.1.1 count=3 interval=1s] < 1) do={ :if ([:len [/ip route find comment=\"Default WAN2 CLARO1\" disabled=no]] > 0) do={ :log warning \"CLARO_1 SIN INTERNET - ruta primaria desactivada\"; /ip route disable [find comment=\"Default WAN2 CLARO1\"] } }"
/system script set [find name="WAN2-up"] source=":if ([/ping 1.1.1.1 count=3 interval=1s] > 0) do={ :log warning \"CLARO_1 RESTAURADO - ruta primaria activa\"; /ip route enable [find comment=\"Default WAN2 CLARO1\"] }"
/system script set [find name="WAN3-down"] source=":if ([/ping 9.9.9.9 count=3 interval=1s] < 1) do={ :if ([:len [/ip route find comment=\"Default WAN3 CLARO2\" disabled=no]] > 0) do={ :log warning \"CLARO_2 SIN INTERNET - ruta primaria desactivada\"; /ip route disable [find comment=\"Default WAN3 CLARO2\"] } }"
/system script set [find name="WAN3-up"] source=":if ([/ping 9.9.9.9 count=3 interval=1s] > 0) do={ :log warning \"CLARO_2 RESTAURADO - ruta primaria activa\"; /ip route enable [find comment=\"Default WAN3 CLARO2\"] }"
/system script set [find name="WAN1-down"] source=":if ([/ping 1.0.0.1 count=3 interval=1s] < 1) do={ :if ([:len [/ip route find comment=\"Default WAN1\" disabled=no]] > 0) do={ :log warning \"MOVISTAR SIN INTERNET - ruta primaria desactivada\"; /ip route disable [find comment=\"Default WAN1\"] } }"
/system script set [find name="WAN1-up"] source=":if ([/ping 1.0.0.1 count=3 interval=1s] > 0) do={ :log warning \"MOVISTAR RESTAURADO - ruta primaria activa\"; /ip route enable [find comment=\"Default WAN1\"] }"

/tool netwatch set [find host="1.1.1.1"] up-script="WAN2-up" down-script="WAN2-down" comment="Probe CLARO_1 (WAN2)"

/tool netwatch set [find host="9.9.9.9"] up-script="WAN3-up" down-script="WAN3-down" comment="Probe CLARO_2 (WAN3)"
/tool netwatch set [find host="1.0.0.1"] up-script="WAN1-up" down-script="WAN1-down" comment="Probe MOVISTAR (WAN1)"

:put "=== NETWATCH ==="
/tool netwatch print
