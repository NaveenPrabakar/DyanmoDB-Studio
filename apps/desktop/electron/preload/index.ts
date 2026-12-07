import { contextBridge, ipcRenderer } from "electron";
import { IPC, type StudioApi } from "@nosql-studio/shared-types";

// The renderer only ever sees these functions. No credentials, no AWS SDK, no ipcRenderer.
const api: StudioApi = {
  openConnection: (config) => ipcRenderer.invoke(IPC.openConnection, config),
  closeConnection: () => ipcRenderer.invoke(IPC.closeConnection),
  describeTable: (name) => ipcRenderer.invoke(IPC.describeTable, name),
  listOperations: (limit) => ipcRenderer.invoke(IPC.listOperations, limit),
  restoreOperation: (id) => ipcRenderer.invoke(IPC.restoreOperation, id),
  clearOperations: () => ipcRenderer.invoke(IPC.clearOperations),
  createTable: (spec) => ipcRenderer.invoke(IPC.createTable, spec),
  alterTable: (table, change) => ipcRenderer.invoke(IPC.alterTable, table, change),
  deleteTable: (table, confirmName) => ipcRenderer.invoke(IPC.deleteTable, table, confirmName),
  executeStatement: (req) => ipcRenderer.invoke(IPC.executeStatement, req),
  startExport: (req) => ipcRenderer.invoke(IPC.startExport, req),
  saveExport: (jobId) => ipcRenderer.invoke(IPC.saveExport, jobId),
  jobStatus: (jobId) => ipcRenderer.invoke(IPC.jobStatus, jobId),
  cancelJob: (jobId) => ipcRenderer.invoke(IPC.cancelJob, jobId),
  pickImportFile: () => ipcRenderer.invoke(IPC.pickImportFile),
  previewImport: (uploadId, table) => ipcRenderer.invoke(IPC.previewImport, uploadId, table),
  startImport: (uploadId, table) => ipcRenderer.invoke(IPC.startImport, uploadId, table),
  listConnections: () => ipcRenderer.invoke(IPC.listConnections),
  saveConnection: (config) => ipcRenderer.invoke(IPC.saveConnection, config),
  duplicateConnection: (id, newId, name) => ipcRenderer.invoke(IPC.duplicateConnection, id, newId, name),
  deleteConnection: (id) => ipcRenderer.invoke(IPC.deleteConnection, id),
  listQueries: () => ipcRenderer.invoke(IPC.listQueries),
  saveQuery: (input) => ipcRenderer.invoke(IPC.saveQuery, input),
  deleteQuery: (id) => ipcRenderer.invoke(IPC.deleteQuery, id),
  listTables: () => ipcRenderer.invoke(IPC.listTables),
  queryItems: (req) => ipcRenderer.invoke(IPC.queryItems, req),
  searchVectors: (req) => ipcRenderer.invoke(IPC.searchVectors, req),
  createEmbedding: (req) => ipcRenderer.invoke(IPC.createEmbedding, req),
  putItem: (table, item) => ipcRenderer.invoke(IPC.putItem, table, item),
  deleteItem: (table, key) => ipcRenderer.invoke(IPC.deleteItem, table, key),
};

contextBridge.exposeInMainWorld("studio", api);
