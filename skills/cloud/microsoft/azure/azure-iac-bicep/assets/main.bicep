// Starter: observability foundation and an identity for one workload in one resource group.
// Copy to infra/main.bicep. Deploy with: az deployment group create -g <rg> --parameters infra/main.bicepparam
// Native resources are used so every property is visible; Azure Verified Modules are a good
// alternative once the team is comfortable with Bicep (see the azure-iac-bicep skill, references/bicep-practices.md).

targetScope = 'resourceGroup'

@description('Short workload name used in resource names. Letters, numbers and hyphens.')
@minLength(2)
@maxLength(10)
param workloadName string

@description('Environment name used in resource names and tags.')
@allowed([
  'dev'
  'test'
  'prod'
])
param environmentName string

@description('Azure region for all resources. Defaults to the resource group location.')
param location string = resourceGroup().location

@description('Interactive retention for the Log Analytics workspace, in days.')
@minValue(30)
@maxValue(730)
param logRetentionInDays int = 30

@description('Storage redundancy. Use a zone-redundant SKU where the region supports availability zones.')
@allowed([
  'Standard_LRS'
  'Standard_ZRS'
  'Standard_GRS'
  'Standard_GZRS'
])
param storageSkuName string = 'Standard_ZRS'

@description('Extra tags merged into the default tags.')
param tags object = {}

var suffix = uniqueString(resourceGroup().id)
var defaultTags = union(tags, {
  workload: workloadName
  environment: environmentName
})
// Storage account names: 3-24 characters, lowercase letters and numbers only.
var storageAccountName = take(toLower('st${replace(workloadName, '-', '')}${suffix}'), 24)

// Built-in role: Monitoring Metrics Publisher (needed for Microsoft Entra ingestion into Application Insights).
var monitoringMetricsPublisherRoleId = '3913510d-42f4-4e42-8a64-420c390055eb'

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2025-02-01' = {
  name: 'log-${workloadName}-${environmentName}-${suffix}'
  location: location
  tags: defaultTags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: logRetentionInDays
    features: {
      // Readers need permissions on the resource (or the workspace) to see its logs.
      enableLogAccessUsingOnlyResourcePermissions: true
      // Require Microsoft Entra authentication for ingestion; disable only if legacy agents still need keys.
      disableLocalAuth: true
    }
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${workloadName}-${environmentName}-${suffix}'
  location: location
  tags: defaultTags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
    IngestionMode: 'LogAnalytics'
    // Only Microsoft Entra-authenticated telemetry is accepted.
    DisableLocalAuth: true
  }
}

resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${workloadName}-${environmentName}'
  location: location
  tags: defaultTags
}

resource storage 'Microsoft.Storage/storageAccounts@2025-01-01' = {
  name: storageAccountName
  location: location
  tags: defaultTags
  kind: 'StorageV2'
  sku: {
    name: storageSkuName
  }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    // Force Microsoft Entra authorization; grant data roles to identities instead of sharing keys.
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
    // Starter default. For production, disable public access and add private endpoints.
    publicNetworkAccess: 'Enabled'
  }
}

resource appInsightsPublisher 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(appInsights.id, appIdentity.id, monitoringMetricsPublisherRoleId)
  scope: appInsights
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', monitoringMetricsPublisherRoleId)
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

output logAnalyticsWorkspaceId string = logAnalytics.id
output appInsightsName string = appInsights.name
// Not a credential: with local auth disabled, ingestion also requires a Microsoft Entra token.
output appInsightsConnectionString string = appInsights.properties.ConnectionString
output identityResourceId string = appIdentity.id
output identityClientId string = appIdentity.properties.clientId
output identityPrincipalId string = appIdentity.properties.principalId
output storageAccountName string = storage.name
