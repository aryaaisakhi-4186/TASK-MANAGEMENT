import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Client, TaskItem } from '../types';
import { GoogleDriveService } from './googleDriveService';

export const PDFService = {
  // Generates the PDF and directly emails it to arya.taskmanagement@gmail.com without filling phone storage!
  generateAndEmailReport: async (
    client: Client,
    tasks: TaskItem[],
    firmName = 'M/S. ARYA ASSOCIATES, ACCOUNTS & TAXATION',
    targetEmail = 'arya.taskmanagement@gmail.com'
  ): Promise<{ success: boolean; message: string }> => {
    const doc = new jsPDF();

    // Indian Corporate Header with Gold / Saffron accent
    doc.setFillColor(11, 25, 44);
    doc.rect(0, 0, 210, 38, 'F');

    // Accent line
    doc.setFillColor(218, 165, 32);
    doc.rect(0, 38, 210, 2, 'F');

    // Header Text
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(firmName.toUpperCase(), 14, 16);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(218, 165, 32);
    doc.text('CLIENT STATUTORY COMPLIANCE & STATUS REPORT (TASK-VAANI)', 14, 24);

    doc.setTextColor(200, 200, 200);
    doc.setFontSize(8);
    const reportDate = new Date().toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'short' });
    doc.text(`Generated on: ${reportDate} • Cloud Target: ${targetEmail}`, 14, 31);

    // Client Overview Card
    doc.setTextColor(30, 30, 30);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('CLIENT DETAILS', 14, 48);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Legal Name: ${client.legalName}`, 14, 55);
    doc.text(`Trade Name: ${client.tradeName}`, 14, 61);
    doc.text(`PAN: ${client.pan}`, 14, 67);
    doc.text(`GSTIN: ${client.gstin || 'Not Registered'}`, 110, 55);
    doc.text(`Entity Category: ${client.category}`, 110, 61);
    doc.text(`Assigned Partner/Staff: ${client.assignedTeamName}`, 110, 67);

    // Summary Statistics
    const clientTasks = tasks.filter(t => t.clientId === client.id);
    const total = clientTasks.length;
    const done = clientTasks.filter(t => t.status === 'DONE').length;
    const pending = clientTasks.filter(t => t.status === 'PENDING').length;
    const inProgress = clientTasks.filter(t => t.status === 'IN_PROGRESS').length;

    doc.setFillColor(245, 247, 250);
    doc.roundedRect(14, 73, 182, 14, 2, 2, 'F');
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Compliance Items: ${total}  |  Completed: ${done}  |  In Progress: ${inProgress}  |  Pending: ${pending}`, 18, 82);

    // Compliance Tasks Table
    const tableRows = clientTasks.map((t, idx) => [
      (idx + 1).toString(),
      t.title,
      t.category,
      t.frequency,
      t.dueDate,
      t.status.replace('_', ' '),
      t.priority,
      t.completedAt ? new Date(t.completedAt).toLocaleDateString('en-IN') : '-'
    ]);

    autoTable(doc, {
      startY: 92,
      head: [['#', 'Compliance Title', 'Category', 'Freq', 'Due Date', 'Status', 'Priority', 'Completed']],
      body: tableRows,
      theme: 'grid',
      headStyles: {
        fillColor: [11, 25, 44],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: 'bold'
      },
      bodyStyles: {
        fontSize: 8,
      },
      alternateRowStyles: {
        fillColor: [248, 249, 250]
      },
      columnStyles: {
        0: { cellWidth: 8 },
        1: { cellWidth: 58 },
        2: { cellWidth: 20 },
        3: { cellWidth: 18 },
        4: { cellWidth: 22 },
        5: { cellWidth: 22 },
        6: { cellWidth: 16 },
        7: { cellWidth: 18 },
      }
    });

    const pageHeight = doc.internal.pageSize.height;
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(`Archived to ${targetEmail} • Zero device memory stored.`, 14, pageHeight - 12);
    doc.text('Page 1 of 1', 180, pageHeight - 12);

    // Convert in-memory to base64 string
    const pdfBase64 = doc.output('datauristring');
    const filename = `${client.tradeName.replace(/[^a-zA-Z0-9]/g, '_')}_Compliance_Report.pdf`;

    // Email to arya.taskmanagement@gmail.com
    return await GoogleDriveService.emailPDFReport(client.tradeName, pdfBase64, filename, targetEmail);
  },

  // Fallback direct download if user explicitly wants local copy
  downloadLocalPDF: (client: Client, tasks: TaskItem[], firmName = 'M/S. ARYA ASSOCIATES, ACCOUNTS & TAXATION') => {
    const doc = new jsPDF();
    doc.setFillColor(11, 25, 44);
    doc.rect(0, 0, 210, 38, 'F');
    doc.setFillColor(218, 165, 32);
    doc.rect(0, 38, 210, 2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(firmName.toUpperCase(), 14, 16);
    doc.save(`${client.tradeName.replace(/[^a-zA-Z0-9]/g, '_')}_Compliance.pdf`);
  },

  // Download Full / Filtered Tasks Report PDF for Dashboard & Task Matrix
  downloadTasksReportPDF: (
    tasks: TaskItem[],
    clients: Client[] = [],
    reportTitle = 'STATUTORY COMPLIANCE & TASK MATRIX REPORT',
    filename = 'TASK-VAANI_Compliance_Report.pdf',
    firmName = 'M/S. ARYA ASSOCIATES, ACCOUNTS & TAXATION'
  ) => {
    if (!tasks || tasks.length === 0) {
      alert('No compliance tasks found to export to PDF.');
      return;
    }

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.width;

    // Header bar
    doc.setFillColor(11, 25, 44);
    doc.rect(0, 0, pageWidth, 30, 'F');
    doc.setFillColor(218, 165, 32);
    doc.rect(0, 30, pageWidth, 1.5, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text((firmName || 'M/S. ARYA ASSOCIATES, ACCOUNTS & TAXATION').toUpperCase(), 14, 12);

    doc.setFontSize(10);
    doc.setTextColor(218, 165, 32);
    doc.text(reportTitle.toUpperCase(), 14, 19);

    doc.setFontSize(8);
    doc.setTextColor(210, 210, 210);
    const reportDate = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    const total = tasks.length;
    const done = tasks.filter(t => t.status === 'DONE').length;
    const inProg = tasks.filter(t => t.status === 'IN_PROGRESS').length;
    const pending = tasks.filter(t => t.status === 'PENDING').length;
    doc.text(
      `Generated on: ${reportDate}   |   Total Tasks: ${total}   |   Completed: ${done}   |   In Progress: ${inProg}   |   Pending: ${pending}`,
      14,
      26
    );

    const clientMap = new Map<string, Client>();
    clients.forEach(c => {
      if (c.id) clientMap.set(c.id, c);
      if (c.tradeName) clientMap.set(c.tradeName.toLowerCase().trim(), c);
      if (c.legalName) clientMap.set(c.legalName.toLowerCase().trim(), c);
    });

    const tableRows = tasks.map((t, idx) => {
      const client =
        (t.clientId ? clientMap.get(t.clientId) : undefined) ||
        (t.clientName ? clientMap.get(t.clientName.toLowerCase().trim()) : undefined);

      const taxParts: string[] = [];
      if (client?.pan && client.pan !== 'N/A' && client.pan !== 'PAN-PENDING') taxParts.push(`PAN: ${client.pan}`);
      if (client?.gstin && client.gstin !== 'N/A') taxParts.push(`GST: ${client.gstin}`);
      if (client?.tan && client.tan !== 'N/A') taxParts.push(`TAN: ${client.tan}`);
      if (client?.vatNumber && client.vatNumber !== 'N/A') taxParts.push(`VAT: ${client.vatNumber}`);

      return [
        String(idx + 1),
        t.priority || 'HIGH',
        t.clientName || '-',
        taxParts.join('\n') || '-',
        t.title || '-',
        t.category || '-',
        t.frequency || 'MONTHLY',
        `Rule: ${t.dueDayOrDate || '-'}\n${t.dueDate || '-'}`,
        t.assignedTeamName || '-',
        (t.status || 'PENDING').replace('_', ' '),
      ];
    });

    autoTable(doc, {
      startY: 35,
      head: [['#', 'Priority', 'Client Name', 'Tax IDs (PAN / GST / TAN / VAT)', 'Compliance Task', 'Category', 'Frequency', 'Due Rule & Date', 'Assigned Staff', 'Status']],
      body: tableRows,
      theme: 'grid',
      headStyles: {
        fillColor: [11, 25, 44],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: 'bold',
      },
      bodyStyles: {
        fontSize: 7.5,
        valign: 'middle',
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 9 },
        1: { cellWidth: 18 },
        2: { cellWidth: 42 },
        3: { cellWidth: 46 },
        4: { cellWidth: 52 },
        5: { cellWidth: 20 },
        6: { cellWidth: 20 },
        7: { cellWidth: 24 },
        8: { cellWidth: 24 },
        9: { cellWidth: 18 },
      },
    });

    const dateStamp = new Date().toISOString().split('T')[0];
    const cleanFilename = filename.endsWith('.pdf') ? filename.replace(/\.pdf$/i, `_${dateStamp}.pdf`) : `${filename}_${dateStamp}.pdf`;
    doc.save(cleanFilename);
  }
};
