# InAttend Windows application updates

For the separated office installation use the P28 or newer updater and pass `-Database InAttendProduction` on every command below. For a demo-only host substitute `InAttend`. Earlier stock updaters target the demo. See [production recovery](P28.md) before making changes.

Use the x64 Windows PowerShell console on the service computer. Verify the release ZIP against the separately recorded SHA256, extract it into a new private directory controlled only by the operator and administrators, and run from that directory. Keep the extracted updater available for recovery. Use only trusted builds. The installed SQL Server must retain compatibility level 160 and the existing installation must already have its production dependencies.

~~~powershell
powershell.exe -NoProfile -File .\scripts\windows\update-service.ps1 -Database InAttendProduction
~~~

The default check compares package files, migration hashes and service host source, then verifies the running service, schema, UI, API and configured HTTPS. A different migration set, host or dependency manifest requires a separately planned upgrade. Review application changes for backward-compatible writes. Schedule downtime, finish payroll activity and confirm backup recovery before continuing in elevated Windows PowerShell.

~~~powershell
powershell.exe -NoProfile -File .\scripts\windows\update-service.ps1 -Database InAttendProduction -Mode Upgrade
~~~

Record the printed 32-character snapshot ID. An upgrade takes a verified local copy-only backup of the selected database, stops the service, swaps dist, server, shared and scripts, then starts and checks the application. The service registration, scheduled task, SQL database, migrations, dependencies, configuration and keys stay in place. The task may see brief downtime. A caught swap or startup check failure attempts to restore the previous directories and returns an error even if recovery succeeds. Inspect service health after any error.

To revert the application in a maintenance window, substitute a successful snapshot ID from the same installation. Use the external release updater.

~~~powershell
powershell.exe -NoProfile -File .\scripts\windows\update-service.ps1 -Database InAttendProduction -Mode Rollback -Snapshot <snapshot-id>
~~~

Rollback makes a fresh snapshot of the displaced code and preserves subsequent database writes. It does not restore SQL data. Keep snapshots in Program Files\InAttend\versions protected. Review disk space and archive obsolete versions manually. If interrupted by power loss during a swap, keep the service stopped and reconcile the four directories with the recorded snapshot before startup. Only completed snapshots with boundary.txt and all four directories are usable. Review the health monitor and repeat business checks after a change.

## HTTPS renewal

The existing five-minute health task records renewal details in monitor.jsonl and writes Windows Application warning 1202 from InAttendMonitor at the first check within 60, 30, 14 and 7 days, then daily in the final week and after expiry. A missed interval produces the current warning. Event 1201 covers actual health failures. Reminders use the installed public certificate. Check the task result and Application log regularly. No certificate is automatically changed or emailed. Arrange replacement before expiry, distribute only the new public certificate to approved clients, refresh the office test kit pin and recheck the hostname and IP from a separate PC. The first-time enable-lan installer is not a renewal command.
