# Check InAttend from an approved Windows PC

Use a second PC on 10.35.24.0/23. Extract the client ZIP into a writable folder. Open Windows PowerShell there and run

~~~powershell
powershell.exe -NoProfile -File .\test-office-https.ps1
~~~

This uses Windows curl.exe with the supplied public certificate and a pinned public key. No administrator permissions, Node, SQL tools, InAttend login or permanent trust changes are needed. Use an up-to-date Windows curl with Schannel support for --cacert and --pinnedpubkey. After certificate rotation, issue a new kit with the new pin and public certificate.

A passing https-*.json report must say LAN client and show four HTTP 200 responses from 10.35.24.144 with a different source address. The script checks the UI and health endpoint by IP and then by DESKTOP-GATL549 using Windows name resolution. Keep the report internal. It contains LAN addresses. The server-only -LocalSmoke option cannot establish remote access.

If only the IP passes, check local name resolution for DESKTOP-GATL549. If neither passes, confirm the approved subnet, server address, private Ethernet profile and InAttend service. Check the PC clock and certificate expiry for TLS errors. Keep verification enabled and leave the firewall scope intact.

The test trusts the public certificate for these requests only. Browser trust must be set up separately by the approved administrator. After trust is configured, open https://DESKTOP-GATL549/ and confirm the sign-in page loads without certificate warnings.
