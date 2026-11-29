# Run once as Administrator if Windows blocks connections from shop Wi-Fi.
$ErrorActionPreference = 'Stop'
$ruleName = 'ShopSuite Shop Phones'
if (!(Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787 -Profile Private -RemoteAddress LocalSubnet | Out-Null
}
Write-Host 'Phone access enabled on trusted private networks, TCP port 8787 only.'
