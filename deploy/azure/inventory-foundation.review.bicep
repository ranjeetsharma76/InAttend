// REVIEW ONLY. Do not deploy until names, region, network, cost, RBAC and
// retention are approved. This does not lock an immutability policy or
// provision an independent checkpoint; it is NOT production-ready.
targetScope = 'resourceGroup'

@minLength(3)
@maxLength(24)
param storageAccountName string
@minLength(3)
@maxLength(63)
param containerName string
param location string
@allowed([
  'Standard_LRS'
  'Standard_ZRS'
  'Standard_GRS'
  'Standard_GZRS'
])
param skuName string
@minLength(1)
param allowedIpv4Cidrs array
param readerPrincipalId string
@minValue(1)
@maxValue(365)
param recoveryRetentionDays int

resource account 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageAccountName
  location: location
  kind: 'StorageV2'
  sku: { name: skuName }
  properties: {
    supportsHttpsTrafficOnly: true
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
    isHnsEnabled: false
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'None'
      defaultAction: 'Deny'
      ipRules: [for cidr in allowedIpv4Cidrs: {
        action: 'Allow'
        value: cidr
      }]
    }
  }
}

resource blobs 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: account
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: {
      enabled: true
      days: recoveryRetentionDays
    }
    containerDeleteRetentionPolicy: {
      enabled: true
      days: recoveryRetentionDays
    }
  }
}

resource inventory 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobs
  name: containerName
  properties: {
    publicAccess: 'None'
    immutableStorageWithVersioning: { enabled: true }
  }
}

resource reader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: inventory
  name: guid(inventory.id, readerPrincipalId, 'inattend-inventory-reader')
  properties: {
    principalId: readerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1')
  }
}
