# Fase 0 - backup antes de tocar netwatch
/export file=pre-flappingfix-20261128
:delay 2s
/system backup save name=pre-flappingfix-20261128
:delay 2s
:put "=== ARCHIVOS ==="
/file print where name~"pre-flappingfix"
