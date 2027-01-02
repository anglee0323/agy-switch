import { Outlet } from 'react-router-dom';
import TopBar from './TopBar';
import { AutoSwitchStatusBar } from '../autoSwitch/AutoSwitch';
import ToastContainer from '../common/ToastContainer';

function Layout() {
    return (
        <div className="flex h-screen flex-col bg-bg text-fg">
            <ToastContainer />
            <TopBar />
            <AutoSwitchStatusBar />
            <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                <Outlet />
            </main>
        </div>
    );
}

export default Layout;
