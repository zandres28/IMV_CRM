# Fase 2 - validacion post-cambio
:put "=== NETWATCH ==="
/tool netwatch print
:put "=== RUTAS PRIMARIAS ==="
/ip route print where comment~"Default WAN"
:put "=== PING GATEWAYS ==="
/ping 192.168.40.1 count=10 interval=0.5s
/ping 192.168.50.1 count=10 interval=0.5s
:put "=== PING PROBES ==="
/ping 1.1.1.1 count=10 interval=0.5s
/ping 9.9.9.9 count=10 interval=0.5s
:put "=== TRAFICO ==="
/interface monitor-traffic 10-WAN3,11-WAN2,bridge_lan once
:put "=== CONNMARKS ==="
/ip firewall connection print count-only where connection-mark="WAN2_conn"
/ip firewall connection print count-only where connection-mark="WAN3_conn"
/ip firewall connection print count-only where connection-mark="WAN1_conn"
/ip firewall connection print count-only where connection-mark="no-mark"
:put "=== FLAPS RECIENTES ==="
/log print where topics~"interface"
:put "=== EVENTOS SCRIPT ==="
/log print where topics~"script"
