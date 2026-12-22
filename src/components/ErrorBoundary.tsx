import {AlertTriangle,Home,RefreshCw} from 'lucide-react';
import {Component,type ErrorInfo,type ReactNode} from 'react';

interface Props{
  children:ReactNode;
  onHome?:()=>void;
}

interface State{
  error:Error|null;
}

export class ErrorBoundary extends Component<Props,State>{
  state:State={error:null};

  static getDerivedStateFromError(error:Error):State{
    return {error};
  }

  componentDidCatch(error:Error,_info:ErrorInfo){
    console.error('View render error:',error.message);
  }

  render(){
    if(!this.state.error)return this.props.children;
    const staleBundle=/failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading chunk .* failed/i.test(this.state.error.message);
    return <section className="panel error-boundary-card" role="alert">
      <div className="panel-body" style={{display:'grid',gap:12,padding:24}}>
        <div style={{display:'flex',alignItems:'center',gap:10}}>
          <span className="kpi-icon badge-bad" aria-hidden="true"><AlertTriangle size={20}/></span>
          <div>
            <h2 style={{margin:0,fontSize:16}}>This view could not be displayed</h2>
            <p className="muted" style={{margin:'2px 0 0',fontSize:13}}>An unexpected display error occurred in this section. Your session and data remain safe.</p>
          </div>
        </div>
        <div className="alert error" style={{margin:0}}>{this.state.error.message||'Unexpected interface error.'}</div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button type="button" className="button primary sm" onClick={()=>staleBundle?window.location.reload():this.setState({error:null})}><RefreshCw size={13}/>{staleBundle?'Reload application':'Reload view'}</button>
          {this.props.onHome&&<button type="button" className="button sm" onClick={()=>{this.setState({error:null});this.props.onHome?.()}}><Home size={13}/>Return to Dashboard</button>}
        </div>
      </div>
    </section>;
  }
}
