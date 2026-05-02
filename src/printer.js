const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

function escapePowerShellString(value) {
  return String(value || '').replace(/'/g, "''");
}

function printRaw(buffer, printerName) {
  return new Promise((resolve, reject) => {
    const tempDir = os.tmpdir();
    const filePath = path.join(tempDir, `gardens-cupom-${Date.now()}.bin`);
    const psPath = path.join(tempDir, `gardens-print-${Date.now()}.ps1`);

    fs.writeFileSync(filePath, buffer);

    const safePrinterName = escapePowerShellString(printerName);
    const safeFilePath = escapePowerShellString(filePath);

    const psScript = `
$printerName = '${safePrinterName}'
$filePath = '${safeFilePath}'

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class DOCINFOA
    {
        [MarshalAs(UnmanagedType.LPStr)]
        public string pDocName;
        [MarshalAs(UnmanagedType.LPStr)]
        public string pOutputFile;
        [MarshalAs(UnmanagedType.LPStr)]
        public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

    [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true, ExactSpelling=true, CallingConvention=CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, Int32 dwCount, out Int32 dwWritten);

    public static bool SendBytesToPrinter(string printerName, byte[] bytes)
    {
        IntPtr hPrinter;
        DOCINFOA di = new DOCINFOA();
        di.pDocName = "Gardens Cupom";
        di.pDataType = "RAW";

        if (!OpenPrinter(printerName.Normalize(), out hPrinter, IntPtr.Zero))
        {
            throw new Exception("Nao foi possivel abrir a impressora: " + printerName);
        }

        try
        {
            if (!StartDocPrinter(hPrinter, 1, di))
            {
                throw new Exception("Nao foi possivel iniciar o documento RAW.");
            }

            try
            {
                if (!StartPagePrinter(hPrinter))
                {
                    throw new Exception("Nao foi possivel iniciar a pagina.");
                }

                try
                {
                    int written;
                    bool success = WritePrinter(hPrinter, bytes, bytes.Length, out written);

                    if (!success || written != bytes.Length)
                    {
                        throw new Exception("Falha ao enviar bytes para a impressora.");
                    }
                }
                finally
                {
                    EndPagePrinter(hPrinter);
                }
            }
            finally
            {
                EndDocPrinter(hPrinter);
            }
        }
        finally
        {
            ClosePrinter(hPrinter);
        }

        return true;
    }
}
"@

$bytes = [System.IO.File]::ReadAllBytes($filePath)
[RawPrinterHelper]::SendBytesToPrinter($printerName, $bytes)
`;

    fs.writeFileSync(psPath, psScript, 'utf8');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psPath],
      { windowsHide: true },
      (error, stdout, stderr) => {
        try {
          fs.unlinkSync(filePath);
        } catch (_) {}

        try {
          fs.unlinkSync(psPath);
        } catch (_) {}

        if (error) {
          reject(new Error(stderr || error.message));
          return;
        }

        resolve(true);
      }
    );
  });
}

module.exports = {
  printRaw,
};