using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Weizuo;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        bool smoke = args.Contains("--smoke-test");
        using var mutex = new Mutex(true, smoke ? "Weizuo.Desktop.Test" : "Weizuo.Desktop", out bool first);
        if (!first) return;
        Application.Run(new RoomWindow(smoke, args.Contains("--tray")));
    }
}

internal sealed class RoomWindow : Form
{
    private const string Origin = "https://weizuo.example";
    private readonly WebView2 view = new() { Dock = DockStyle.Fill };
    private readonly System.Windows.Forms.Timer pulse = new() { Interval = 30000 };
    private readonly NotifyIcon tray = new();
    private bool quitting, ready;
    private readonly bool smoke;
    private readonly ToolStripMenuItem background = new("本次运行允许托盘闲聊（按量计费）") { CheckOnClick = true };
    private readonly ToolStripMenuItem notify = new("新消息通知") { CheckOnClick = true, Checked = true };

    public RoomWindow(bool test, bool startHidden)
    {
        smoke = test;
        Text = "围坐";
        Width = 1160;
        Height = 820;
        MinimumSize = new Size(390,480);
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(view);
        if (smoke || startHidden) { Opacity = 0; ShowInTaskbar = false; }
        if (!smoke) SetUpTray();
        Shown += async (_,_) => {
            try {
                var path = smoke ? Path.Combine(Path.GetTempPath(),"Weizuo-smoke-"+Guid.NewGuid()) :
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Weizuo","WebView");
                var environment = await CoreWebView2Environment.CreateAsync(null,path);
                await view.EnsureCoreWebView2Async(environment);
                var core = view.CoreWebView2;
                core.SetVirtualHostNameToFolderMapping("weizuo.example", Path.Combine(AppContext.BaseDirectory,"web"),
                    CoreWebView2HostResourceAccessKind.DenyCors);
                core.NavigationStarting += (_,e) => e.Cancel = !e.Uri.StartsWith(Origin+"/",StringComparison.Ordinal);
                core.NewWindowRequested += (_,e) => e.Handled = true;
                core.WebMessageReceived += (_,e) => {
                    if (!e.Source.StartsWith(Origin+"/",StringComparison.Ordinal)) return;
                    var signal = e.TryGetWebMessageAsString();
                    if (signal == "ready") {
                        ready = true;
                        if (smoke) { Exit(0); return; }
                        if (startHidden) Hide();
                    }
                    if (signal == "appointment" && !smoke && notify.Checked && !Visible)
                        tray.ShowBalloonTip(3000,"围坐","有约定到期，打开围坐查看。",ToolTipIcon.Info);
                    if (signal == "new-round" && notify.Checked && !Visible)
                        tray.ShowBalloonTip(3000,"围坐","群里有了新消息，双击托盘图标查看。",ToolTipIcon.Info);
                };
                pulse.Tick += (_,_) => {
                    if (smoke && !ready) { Exit(2); return; }
                    if (ready && !Visible && background.Checked) core.PostWebMessageAsString("tray-tick");
                };
                pulse.Start();
                core.Navigate(Origin+"/index.html");
            } catch (Exception ex) {
                if (!smoke) MessageBox.Show("无法打开围坐，请检查 WebView2 运行时。\n"+ex.Message,"围坐");
                Exit(1);
            }
        };
        Resize += (_,_) => { if (WindowState == FormWindowState.Minimized && !smoke) Hide(); };
        FormClosing += (_,e) => {
            if (!quitting && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
        };
        FormClosed += (_,_) => { pulse.Dispose(); tray.Dispose(); };
    }

    private void Exit(int status)
    {
        quitting = true;
        Environment.ExitCode = status;
        Close();
    }

    private void Restore()
    {
        if (ready) view.CoreWebView2.PostWebMessageAsString("tray-stop");
        ShowInTaskbar = true;
        Opacity = 1;
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    private void SetUpTray()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("打开围坐", null, (_,_) => Restore());
        menu.Items.Add(notify);
        menu.Items.Add(background);
        background.CheckedChanged += (_,_) => {
            if (ready && !background.Checked) view.CoreWebView2.PostWebMessageAsString("tray-stop");
        };
        // Startup is a visible per-user preference. Never changed during installation or startup.
        const string startup = @"Software\Microsoft\Windows\CurrentVersion\Run";
        var command = "\"" + Application.ExecutablePath + "\" --tray";
        using var settings = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(startup);
        var launch = new ToolStripMenuItem("登录 Windows 时启动") { Checked = settings?.GetValue("Weizuo") as string == command };
        launch.Click += (_,_) => {
            try {
                using var key = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(startup);
                if (launch.Checked) key.DeleteValue("Weizuo", false);
                else key.SetValue("Weizuo", command);
                launch.Checked = !launch.Checked;
            } catch { MessageBox.Show("无法保存开机启动设置。","围坐"); }
        };
        menu.Items.Add(launch);
        menu.Items.Add("退出围坐",null,(_,_)=>Exit(0));
        using var bitmap = new Bitmap(Path.Combine(AppContext.BaseDirectory,"web","app-192.png"));
        using var scaled = new Bitmap(bitmap,new Size(32,32));
        Icon = Icon.FromHandle(scaled.GetHicon());
        tray.Icon = Icon;
        tray.Text = "围坐 · 双击打开，右键设置";
        tray.ContextMenuStrip = menu;
        tray.DoubleClick += (_,_)=>Restore();
        tray.Visible = true;
    }
}
