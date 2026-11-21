'use strict';
const { spawn } = require('node:child_process');
// Static PowerShell source: credentials are entered inside the dialog, never in command arguments.
const dialogScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = 'SalvaCut - conectar ao Telegram'
$form.ClientSize = New-Object System.Drawing.Size(485,185)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$label = New-Object System.Windows.Forms.Label
$label.Text = 'Cole o token do BotFather. Apos validar, sera salvo criptografado nesta conta do Windows.'
$label.Location = New-Object System.Drawing.Point(18,18)
$label.Size = New-Object System.Drawing.Size(450,38)
$box = New-Object System.Windows.Forms.TextBox
$box.Location = New-Object System.Drawing.Point(18,60)
$box.Size = New-Object System.Drawing.Size(445,26)
$box.UseSystemPasswordChar = $true
$box.MaxLength = 200
$box.ShortcutsEnabled = $true
$paste = New-Object System.Windows.Forms.Button
$paste.Text = 'Colar token'
$paste.Location = New-Object System.Drawing.Point(18,112)
$paste.Size = New-Object System.Drawing.Size(110,32)
$paste.Add_Click({
  try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $box.Text = [System.Windows.Forms.Clipboard]::GetText().Trim(); $box.Focus() } }
  catch { [void][System.Windows.Forms.MessageBox]::Show('Nao foi possivel ler a area de transferencia. Tente Ctrl+V no campo.') }
})
$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'Conectar'
$ok.Location = New-Object System.Drawing.Point(238,112)
$ok.Size = New-Object System.Drawing.Size(110,32)
$ok.Add_Click({
  if ($box.Text.Trim() -match '^\\d+:[\\w-]{30,}$') { $form.DialogResult = [System.Windows.Forms.DialogResult]::OK; $form.Close() }
  else { [void][System.Windows.Forms.MessageBox]::Show('Confira o token: copie somente o valor fornecido pelo BotFather, sem aspas ou crases.') }
})
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancelar'
$cancel.Location = New-Object System.Drawing.Point(353,112)
$cancel.Size = New-Object System.Drawing.Size(110,32)
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.Controls.AddRange(@($label,$box,$paste,$ok,$cancel))
$form.AcceptButton = $ok
$form.CancelButton = $cancel
$form.Add_Shown({ $box.Focus() })
try {
  if ($form.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($box.Text.Trim()) }
} finally { $box.Clear(); $form.Dispose() }
`;
function windowsTokenPrompt(launch = spawn) {
  return new Promise((resolve, reject) => {
    const child = launch('powershell.exe', ['-NoProfile', '-STA', '-Command', dialogScript], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let token = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { token += chunk; });
    child.on('error', () => reject(new Error('Nao foi possivel abrir a janela de token. Execute node iniciar.cjs --terminal para usar o terminal.')));
    child.on('close', code => {
      if (code !== 0) return reject(new Error('A janela de token nao abriu. Execute node iniciar.cjs --terminal para usar o terminal.'));
      if (!token.trim()) return reject(new Error('Inicializacao cancelada.'));
      resolve(token.trim());
    });
  });
}
module.exports = { windowsTokenPrompt, dialogScript };
