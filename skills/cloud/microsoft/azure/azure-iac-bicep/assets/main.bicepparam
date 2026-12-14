// Parameters for main.bicep. Create one file per environment, for example main.dev.bicepparam and main.prod.bicepparam.
using 'main.bicep'

param workloadName = 'contoso'
param environmentName = 'dev'
param logRetentionInDays = 30
param storageSkuName = 'Standard_ZRS'
param tags = {
  costCenter: 'cc-1234'
  owner: 'platform-team'
}
